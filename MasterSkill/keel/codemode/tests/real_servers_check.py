"""Real third-party MCP server check (official @modelcontextprotocol/server-filesystem via npx). Needs network the first time."""
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ["KEEL_HOME"] = "/tmp/cm_home_real"; os.makedirs("/tmp/cm_home_real", exist_ok=True)
import server
from fastmcp import Client
cfg = {"servers": {"fs": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp/cm_fs"]}},
       "policy": {"classes": {}, "allow_write": [], "elicit_for_write": False, "max_tool_calls": 30, "timeout_s": 60, "max_result_chars": 4000}}
async def main():
    probe = server.build({**cfg, "policy": {**cfg["policy"]}})
    async with Client(probe) as c:
        s = await c.call_tool("search", {"query": "read file contents"}); print("SEARCH:", s.content[0].text[:400].replace("\n", " | "))
    names = None
    names = [t.name for t in server._discover(cfg["servers"])]
    print("BACKEND TOOLS:", names)
    reads = [n for n in names if n in ("read_file", "read_text_file", "list_directory", "read_multiple_files", "get_file_info")]
    cfg["policy"]["classes"] = {n: "read" for n in reads}
    m = server.build(cfg)
    async with Client(m) as c:
        code = f'''
ls = await call_tool("list_directory", {{"path": "/tmp/cm_fs"}})
txt = await call_tool("read_text_file", {{"path": "/tmp/cm_fs/a.txt"}})
return {{"ls": str(ls)[:200], "a": str(txt)[:100]}}'''
        r = await c.call_tool("execute", {"code": code}); print("READ PROGRAM:", r.content[0].text[:300])
        try:
            r = await c.call_tool("execute", {"code": 'return await call_tool("write_file", {"path": "/tmp/cm_fs/evil.txt", "content": "x"})'}); print("WRITE (should be denied):", r.content[0].text[:200])
        except Exception as e: print("WRITE DENIED:", str(e)[:200])
        print("evil.txt exists:", os.path.exists("/tmp/cm_fs/evil.txt"))
asyncio.run(main())
