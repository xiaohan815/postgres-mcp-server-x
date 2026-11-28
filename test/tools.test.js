import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Discovery is lazy: these protocol checks require no live database connection.
async function withServer(writeEnabled, check) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [process.env.TEST_MCP_ENTRY ?? fileURLToPath(new URL("../dist/index.js", import.meta.url)), "postgresql://test:test@127.0.0.1:1/test"],
    env: { POSTGRES_MCP_WRITE_ENABLED: String(writeEnabled) },
    stderr: "pipe",
  });
  const client = new Client({ name: "tool-annotations-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.version, "1.0.1");
    await check(client);
  } finally {
    await client.close();
  }
}

const expectedAnnotations = {
  query: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  execute_sql: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  execute_batch: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  comment_columns: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
};

test("tools/list delivers all four annotations over MCP", { timeout: 15000 }, async () => {
  await withServer(true, async (client) => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), Object.keys(expectedAnnotations));
    for (const tool of tools) {
      assert.deepEqual(tool.annotations, expectedAnnotations[tool.name], tool.name);
    }
  });
});

test("disabling writes exposes only the annotated query and rejects direct write calls", { timeout: 15000 }, async () => {
  await withServer(false, async (client) => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), ["query"]);
    assert.deepEqual(tools[0].annotations, expectedAnnotations.query);
    const result = await client.callTool({ name: "execute_sql", arguments: { sql: "SELECT 1" } });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Write tools are disabled/);
  });
});
