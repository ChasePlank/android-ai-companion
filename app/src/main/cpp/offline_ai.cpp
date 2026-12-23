#include <jni.h>
#include "llama.h"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <vector>

static std::atomic_bool stopped{false};
static std::once_flag initialized;
static std::mutex inference_mutex;
static std::unique_ptr<llama_model, decltype(&llama_model_free)> cached_model(nullptr, llama_model_free);
static std::string cached_path;
using Clock = std::chrono::steady_clock;
static double elapsed(Clock::time_point t) { return std::chrono::duration<double, std::milli>(Clock::now() - t).count(); }
static bool abort_run(void *) { return stopped.load(); }
static bool load_progress(float, void *) { return !stopped.load(); }
static void check_stop() { if (stopped.load()) throw std::runtime_error("Cancelled"); }
// Decodes `count` tokens that continue the sequence in `context` (positions follow the KV cache). Logits come from the last token only.
static bool decode_tokens(llama_context * context, llama_token * tokens, int count) {
    llama_batch batch = llama_batch_get_one(tokens, count);
    return llama_decode(context, batch) == 0;
}
extern "C" JNIEXPORT void JNICALL Java_com_chase_companion_OfflineAi_resetNative(JNIEnv *, jclass) { stopped.store(false); }
extern "C" JNIEXPORT void JNICALL Java_com_chase_companion_OfflineAi_cancelNative(JNIEnv *, jclass) { stopped.store(true); }
extern "C" JNIEXPORT void JNICALL Java_com_chase_companion_OfflineAi_releaseNative(JNIEnv *, jclass) {
    std::lock_guard<std::mutex> lock(inference_mutex);
    cached_model.reset(); cached_path.clear();
}
extern "C" JNIEXPORT jdoubleArray JNICALL Java_com_chase_companion_OfflineAi_runNative(JNIEnv * env, jclass, jstring filename, jbyteArray input, jint threads, jobject sink) {
    std::lock_guard<std::mutex> lock(inference_mutex);
    try {
        check_stop();
        std::call_once(initialized, [] { llama_backend_init(); });
        jclass type = env->GetObjectClass(sink);
        jmethodID phase = env->GetMethodID(type, "phase", "(Ljava/lang/String;)V");
        jmethodID chunk = env->GetMethodID(type, "chunk", "([B)V");
        env->DeleteLocalRef(type);
        if (env->ExceptionCheck()) return nullptr;
        auto status = [&](const char * text) {
            jstring message = env->NewStringUTF(text);
            if (!message) throw std::runtime_error("Could not allocate status message");
            env->CallVoidMethod(sink, phase, message); env->DeleteLocalRef(message);
            if (env->ExceptionCheck()) throw std::runtime_error("Status callback failed");
        };
        const char * rawpath = env->GetStringUTFChars(filename, nullptr);
        if (!rawpath) return nullptr;
        std::string path(rawpath); env->ReleaseStringUTFChars(filename, rawpath);
        // Kotlin supplies complete role-delimited ChatML. Never nest it inside a user turn.
        std::string prompt(env->GetArrayLength(input), '\0');
        env->GetByteArrayRegion(input, 0, prompt.size(), reinterpret_cast<jbyte *>(prompt.data()));
        if (env->ExceptionCheck()) return nullptr;
        // ChatML (Qwen) or Gemma 4 turns, both built complete by Kotlin. Never nest one inside a user turn.
        const bool gemma = prompt.rfind("<bos><|turn>", 0) == 0;
        if (!gemma && prompt.rfind("<|im_start|>system\n", 0) != 0) throw std::runtime_error("Expected a complete formatted chat prompt");
        auto started = Clock::now();
        if (!cached_model || cached_path != path) {
            status("Loading bundled model on CPU..."); cached_model.reset(); cached_path.clear();
            auto mp = llama_model_default_params(); mp.n_gpu_layers = 0; mp.progress_callback = load_progress;
            std::unique_ptr<llama_model, decltype(&llama_model_free)> loaded(llama_model_load_from_file(path.c_str(), mp), llama_model_free);
            check_stop();
            if (!loaded) throw std::runtime_error("Could not load bundled model; check available memory");
            cached_model = std::move(loaded); cached_path = path;
        } else status("Reusing resident bundled model; creating a fresh context...");
        check_stop();
        const llama_vocab * vocab = llama_model_get_vocab(cached_model.get());
        int count = -llama_tokenize(vocab, prompt.data(), prompt.size(), nullptr, 0, false, true);
        if (count <= 0 || count > 3900) throw std::runtime_error("Prompt is too long for the diagnostic context");
        std::vector<llama_token> tokens(count);
        count = llama_tokenize(vocab, prompt.data(), prompt.size(), tokens.data(), tokens.size(), false, true);
        if (count <= 0) throw std::runtime_error("Prompt tokenization failed");
        auto cp = llama_context_default_params(); cp.n_ctx = 4096; cp.n_batch = 128; cp.n_ubatch = 64;
        cp.n_threads = cp.n_threads_batch = std::clamp<int>(threads, 1, 4); cp.abort_callback = abort_run;
        std::unique_ptr<llama_context, decltype(&llama_free)> context(llama_init_from_model(cached_model.get(), cp), llama_free);
        if (!context) throw std::runtime_error("Could not allocate inference context");
        double load_ms = elapsed(started);
        status("Processing chat turns locally...");
        auto prefill = Clock::now();
        for (int pos = 0; pos < count; pos += 128) {
            check_stop();
            if (!decode_tokens(context.get(), tokens.data() + pos, std::min(128, count - pos))) { check_stop(); throw std::runtime_error("Prompt evaluation failed"); }
        }
        double prefill_ms = elapsed(prefill);
        std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> sampler(llama_sampler_chain_init(llama_sampler_chain_default_params()), llama_sampler_free);
        if (!sampler) throw std::runtime_error("Could not allocate sampler");
        // Qwen: top-k 20, top-p 0.8, temperature 0.7. Gemma 4 (Google's recommended settings): top-k 64, top-p 0.95, temperature 1.0.
        const int top_k = gemma ? 64 : 20; const float top_p = gemma ? 0.95f : 0.8f, temperature = gemma ? 1.0f : 0.7f;
        const int max_new = gemma ? 384 : 128;
        llama_sampler_chain_add(sampler.get(), llama_sampler_init_top_k(top_k));
        llama_sampler_chain_add(sampler.get(), llama_sampler_init_top_p(top_p, 1));
        llama_sampler_chain_add(sampler.get(), llama_sampler_init_temp(temperature));
        llama_sampler_chain_add(sampler.get(), llama_sampler_init_dist(42));
        std::string config = std::string(gemma ? "Generating locally with Gemma; " : "Generating locally; ") + "top-k=" + std::to_string(top_k) + " seed=42; threads=" + std::to_string(cp.n_threads) + "; prompt tokens=" + std::to_string(count);
        status(config.c_str());
        auto generation = Clock::now(); int generated = 0; double first_ms = -1;
        for (; generated < max_new; ) {
            check_stop(); llama_token token = llama_sampler_sample(sampler.get(), context.get(), -1);
            if (llama_vocab_is_eog(vocab, token)) break;
            std::vector<char> piece(256);
            int n = llama_token_to_piece(vocab, token, piece.data(), piece.size(), 0, false);
            if (n < 0) { piece.resize(-n); n = llama_token_to_piece(vocab, token, piece.data(), piece.size(), 0, false); }
            if (n < 0) throw std::runtime_error("Could not decode generated token");
            jbyteArray bytes = env->NewByteArray(n); if (!bytes) return nullptr;
            env->SetByteArrayRegion(bytes, 0, n, reinterpret_cast<const jbyte *>(piece.data()));
            env->CallVoidMethod(sink, chunk, bytes); env->DeleteLocalRef(bytes);
            if (env->ExceptionCheck()) return nullptr;
            if (generated == 0) first_ms = load_ms + prefill_ms + elapsed(generation);
            generated++; if (generated == max_new) break;
            if (!decode_tokens(context.get(), &token, 1)) { check_stop(); throw std::runtime_error("Generation failed"); }
        }
        double values[] = {load_ms, prefill_ms, elapsed(generation), static_cast<double>(generated), first_ms};
        jdoubleArray result = env->NewDoubleArray(5); if (result) env->SetDoubleArrayRegion(result, 0, 5, values); return result;
    } catch (const std::exception & error) {
        if (!env->ExceptionCheck()) env->ThrowNew(env->FindClass("java/lang/RuntimeException"), error.what());
        return nullptr;
    }
}
