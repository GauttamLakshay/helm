#!/usr/bin/env python3
"""
Helm Python sidecar for the official `google-antigravity` Python SDK.

Protocol: newline-delimited JSON (NDJSON) over stdin/stdout.
Never fabricates responses or endpoints. If `google-antigravity` is not installed,
the `probe` command returns available=false with honest diagnostic details.

Commands (stdin JSON line):
  {"id": "1", "cmd": "probe"}
  {"id": "2", "cmd": "run", "prompt": "...", "instructions": "...", "apiKey": "...", "vertex": false, "project": null, "location": null}
  {"id": "3", "cmd": "cancel", "targetId": "2"}
  {"id": "4", "cmd": "shutdown"}
"""

from __future__ import annotations

import asyncio
import importlib.metadata
import json
import os
import sys
from typing import Any, Dict, Optional

ACTIVE_RESPONSES: Dict[str, Any] = {}
WRITE_LOCK = asyncio.Lock()


async def emit(payload: Dict[str, Any]) -> None:
    async with WRITE_LOCK:
        sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def probe_sdk() -> Dict[str, Any]:
    try:
        import google.antigravity  # type: ignore  # noqa: F401
        version = importlib.metadata.version("google-antigravity")
        return {
            "type": "probe_result",
            "available": True,
            "pythonVersion": sys.version.split()[0],
            "sdkVersion": version,
            "hasEnvKey": bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("VERTEX_API_KEY")),
            "message": f"google-antigravity {version} ready.",
        }
    except Exception as exc:
        return {
            "type": "probe_result",
            "available": False,
            "pythonVersion": sys.version.split()[0],
            "sdkVersion": None,
            "hasEnvKey": bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("VERTEX_API_KEY")),
            "message": (
                "Official `google-antigravity` Python package is not installed or failed to import. "
                "Install with: pip install google-antigravity. "
                f"Detail: {type(exc).__name__}: {exc}"
            ),
        }


async def handle_run(req: Dict[str, Any]) -> None:
    req_id = str(req.get("id", ""))
    try:
        from google.antigravity import Agent, BuiltinTools, LocalAgentConfig  # type: ignore
        from google.antigravity import policy as ag_policy  # type: ignore
    except Exception as exc:
        await emit({
            "id": req_id,
            "type": "error",
            "message": f"google-antigravity SDK unavailable: {exc}",
        })
        return

    prompt = str(req.get("prompt", ""))
    instructions: Optional[str] = req.get("instructions") or None
    model_name: Optional[str] = req.get("model") or None
    workspace_path: Optional[str] = req.get("workspacePath") or None
    allow_write = bool(req.get("allowWrite", False))
    allow_commands = bool(req.get("allowCommands", False))
    conversation_id: Optional[str] = req.get("conversationId") or None
    save_dir: Optional[str] = req.get("saveDir") or None
    api_key: Optional[str] = req.get("apiKey") or os.environ.get("GEMINI_API_KEY") or os.environ.get("VERTEX_API_KEY")
    vertex = bool(req.get("vertex", False))
    project = req.get("project") or None
    location = req.get("location") or None

    cfg_kwargs: Dict[str, Any] = {}
    policies: list[Any] = []
    if instructions:
        cfg_kwargs["system_instructions"] = instructions
    if model_name:
        cfg_kwargs["model"] = model_name
    if workspace_path:
        cfg_kwargs["workspaces"] = [workspace_path]
        policies.extend(ag_policy.workspace_only([workspace_path]))
    if not allow_write:
        policies.append(ag_policy.deny(BuiltinTools.CREATE_FILE.value, reason="Read-only delegation policy"))
        policies.append(ag_policy.deny(BuiltinTools.EDIT_FILE.value, reason="Read-only delegation policy"))
    else:
        policies.append(ag_policy.allow(BuiltinTools.CREATE_FILE.value))
        policies.append(ag_policy.allow(BuiltinTools.EDIT_FILE.value))
    if not allow_commands:
        policies.append(ag_policy.deny(BuiltinTools.RUN_COMMAND.value, reason="Shell commands disabled for this specialist"))
    if policies:
        cfg_kwargs["policies"] = policies
    if conversation_id:
        cfg_kwargs["conversation_id"] = conversation_id
    if save_dir:
        os.makedirs(save_dir, exist_ok=True)
        cfg_kwargs["save_dir"] = save_dir
    if api_key:
        cfg_kwargs["api_key"] = api_key
    if vertex:
        cfg_kwargs["vertex"] = True
        if project:
            cfg_kwargs["project"] = project
        if location:
            cfg_kwargs["location"] = location

    try:
        config = LocalAgentConfig(**cfg_kwargs)
        async with Agent(config) as agent:
            response = await agent.chat(prompt)
            ACTIVE_RESPONSES[req_id] = response
            chunks: list[str] = []
            async for token in response:
                text = str(token)
                chunks.append(text)
                await emit({"id": req_id, "type": "delta", "text": text})
            meta = getattr(response, "usage_metadata", None)
            in_tok = getattr(meta, "prompt_token_count", None) if meta is not None else None
            out_tok = getattr(meta, "candidates_token_count", None) if meta is not None else None
            cached_tok = getattr(meta, "cached_content_token_count", None) if meta is not None else None
            thoughts_tok = getattr(meta, "thoughts_token_count", None) if meta is not None else None
            conv_id = getattr(agent, "conversation_id", None)
            await emit({
                "id": req_id,
                "type": "done",
                "text": "".join(chunks),
                "sessionId": str(conv_id) if conv_id else None,
                "usageAvailable": in_tok is not None and out_tok is not None,
                "inputTokens": in_tok,
                "outputTokens": out_tok,
                "cachedInputTokens": cached_tok,
                "reasoningTokens": thoughts_tok,
            })
    except asyncio.CancelledError:
        await emit({"id": req_id, "type": "cancelled", "message": "Turn cancelled."})
    except Exception as exc:
        await emit({
            "id": req_id,
            "type": "error",
            "message": f"{type(exc).__name__}: {exc}",
        })
    finally:
        ACTIVE_RESPONSES.pop(req_id, None)


async def main() -> None:
    loop = asyncio.get_running_loop()
    tasks: Dict[str, asyncio.Task[None]] = {}

    def read_line() -> str:
        return sys.stdin.readline()

    while True:
        line = await loop.run_in_executor(None, read_line)
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as exc:
            await emit({"type": "error", "message": f"Invalid JSON request: {exc}"})
            continue

        req_id = str(req.get("id", ""))
        cmd = req.get("cmd")

        if cmd == "probe":
            result = probe_sdk()
            result["id"] = req_id
            await emit(result)
        elif cmd == "run":
            task = asyncio.create_task(handle_run(req))
            tasks[req_id] = task
            task.add_done_callback(lambda _t, k=req_id: tasks.pop(k, None))
        elif cmd == "cancel":
            target_id = str(req.get("targetId", ""))
            response = ACTIVE_RESPONSES.get(target_id)
            if response is not None and hasattr(response, "cancel"):
                try:
                    await response.cancel()
                except Exception:
                    pass
            target_task = tasks.get(target_id)
            if target_task is not None and not target_task.done():
                target_task.cancel()
            await emit({"id": req_id, "type": "cancel_ack", "targetId": target_id})
        elif cmd == "shutdown":
            for t in list(tasks.values()):
                if not t.done():
                    t.cancel()
            await emit({"id": req_id, "type": "shutdown_ack"})
            break
        else:
            await emit({"id": req_id, "type": "error", "message": f"Unknown cmd: {cmd}"})


if __name__ == "__main__":
    asyncio.run(main())
