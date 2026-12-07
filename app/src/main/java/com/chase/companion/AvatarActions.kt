package com.chase.companion

import java.util.concurrent.ConcurrentLinkedQueue

/**
 * Lets the character move her own model by writing [ACT: name] in a reply.
 * Only joints that are already calibrated (head, eyes, eyelids) are reachable.
 * The tags are removed from the reply; the floating overlay's animator picks the actions up.
 */
internal object AvatarActions {
    val names = setOf("blink", "nod", "shake", "look_left", "look_right", "look_up", "look_down", "look_center", "squint", "sleepy")
    private val tag = Regex("\\[ACT:\\s*([A-Za-z_]{3,20})\\s*\\]", RegexOption.IGNORE_CASE)
    private class Item(val name: String, val at: Long)
    private val queue = ConcurrentLinkedQueue<Item>()
    private const val MAX_AGE_NS = 15_000_000_000L

    const val RULE = "You can move your own body by putting an action tag in your reply, like [ACT: nod]. Available actions: blink, nod, shake, look_left, look_right, look_up, look_down, look_center, squint, sleepy. Use one only where a person would naturally move, at most two per reply, often none. Never mention these tags."

    /** Queues up to three known actions from [reply] and returns the reply without any action tags. */
    fun extract(reply: String): String {
        tag.findAll(reply).map { it.groupValues[1].lowercase() }.filter { it in names }.take(3)
            .forEach { queue.add(Item(it, System.nanoTime())) }
        while (queue.size > 6) queue.poll()
        return reply.replace(tag, "").replace(Regex("[ \\t]+\\n"), "\n").trim()
    }

    /** Next queued action that is still fresh, or null. */
    fun next(): String? {
        val now = System.nanoTime()
        while (true) {
            val item = queue.poll() ?: return null
            if (now - item.at < MAX_AGE_NS) return item.name
        }
    }
}
