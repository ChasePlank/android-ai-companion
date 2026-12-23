
## Chat model: bundled Qwen or downloaded Gemma 4 E2B
- The app still bundles Qwen3-4B (always works, no download). Settings > Phone agent > "Chat model" can download Gemma 4 E2B (a Q4 GGUF from the ggml-org repo, falling back to unsloth; about 3 GB), verify its SHA-256 against Hugging Face's published hash, resume interrupted downloads, and switch between the two. Deleting the download returns to Qwen.
- Gemma is not bundled because a 3 GB file is too large for an APK asset (and would be stored twice after first launch).
- The engine is llama.cpp release b10000 (Gemma 4 support, stable `llama_decode` API). The native code detects the prompt format: ChatML for Qwen, `<bos><|turn>role ... <turn|>` for Gemma (thinking channel closed), with each model's recommended sampling (Gemma: top-k 64, top-p 0.95, temperature 1.0; up to 384 new tokens versus 128 for Qwen).
- Untested on a device at the time of writing: CI proves the app and native engine compile, not that Gemma loads and answers on your phone. If it fails to load (usually memory), the error shows in chat and "Use bundled Qwen3-4B" switches back.
