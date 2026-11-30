package engine.tools.impl

import engine.tools.ToolArgs
import engine.tools.ToolContext
import engine.tools.ToolHandler
import engine.tools.ToolResult
import engine.tools.crypto.CryptoEngine

/**
 * `crypto@1` — stateless Web Crypto primitives.
 *
 * The handler deliberately owns no state: no identity, no session, no storage. A workspace that
 * needs a protocol keeps its state in its own collection and chains these operations, so the
 * capability stays universal instead of encoding one protocol's opinion.
 */
class CryptoTool : ToolHandler {
    override val capability: String = "crypto@1"

    override suspend fun invoke(args: ToolArgs, ctx: ToolContext): ToolResult {
        val raw = args.toMap()
        val operation = (raw["op"] ?: raw["operation"] ?: raw["action"] ?: "digest")
            .substringAfterLast('.')
            .lowercase()
        return try {
            ToolResult.Success(CryptoEngine.run(operation, raw))
        } catch (e: IllegalArgumentException) {
            ToolResult.Failed(capability, e.message ?: "invalid crypto arguments")
        } catch (e: Exception) {
            ToolResult.Failed(capability, e.message ?: e::class.java.simpleName)
        }
    }
}
