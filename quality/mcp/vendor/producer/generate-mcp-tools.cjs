#!/usr/bin/env node
/**
 * Generate MCP tool definitions and SDK handler map from bundled public OpenAPI.
 *
 * ARCHITECTURE: handlers MUST delegate to @1msg/sdk (Client) only.
 * Do not emit fetch/axios or raw HTTP — see packages/mcp/ARCHITECTURE.md
 *
 * Input:  public/openapi.bundled.yaml
 * Output: packages/mcp/src/tools.generated.ts
 *         packages/mcp/src/handlers.generated.ts
 */

const fs = require('node:fs');
const path = require('node:path');
const yaml = require('yaml');

const { emitToolsFile, emitHandlersFile } = require('./mcp-output.cjs');
const { parseSdkMethodSignatures } = require('./mcp-sdk-signatures.cjs');
const { collectOperations } = require('./mcp-tool-contract.cjs');

const ROOT = path.resolve(__dirname, '..');
const INPUT_SPEC = path.join(ROOT, 'public/openapi.bundled.yaml');
const OUTPUT_DIR = path.join(ROOT, 'packages/mcp/src');
const TOOLS_FILE = path.join(OUTPUT_DIR, 'tools.generated.ts');
const HANDLERS_FILE = path.join(OUTPUT_DIR, 'handlers.generated.ts');

/** OpenAPI boolean query/body fields that SDK types as boolean (optionalArg returns string). */

/** OpenAPI enum fields that need a cast through `as never` for SDK enums. */

function loadSpec() {
  if (!fs.existsSync(INPUT_SPEC)) {
    console.error(`❌ Bundled OpenAPI spec not found: ${INPUT_SPEC}`);
    console.error(
      '   Run `pnpm run bundle:public` from the repo root, then retry.',
    );
    process.exit(1);
  }
  return yaml.parse(fs.readFileSync(INPUT_SPEC, 'utf8'));
}

/** Collect schema-derived tool contracts in path/method order, retaining operation IDs and the media-ID wire compatibility rule. */

/** SDK camelCases query names (`minTime`); MCP schema keeps OpenAPI names (`min_time`). */

function main() {
  console.log('🔧 Chat API MCP Tools Generator');
  console.log('─'.repeat(50));

  const spec = loadSpec();
  const operations = collectOperations(spec);
  const signatures = parseSdkMethodSignatures();

  if (operations.length === 0) {
    console.error('❌ No operations with operationId found in bundled spec.');
    process.exit(1);
  }

  const missing = operations.filter((op) => !signatures.has(op.operationId));
  if (missing.length > 0) {
    console.warn(
      `⚠️  ${missing.length} operations missing SDK signature (using tag fallback):`,
    );
    for (const op of missing) {
      console.warn(`   - ${op.operationId}`);
    }
  }

  emitToolsFile(operations);
  emitHandlersFile(operations, signatures);

  console.log(`📝 Input:  ${path.relative(ROOT, INPUT_SPEC)}`);
  console.log(`📦 Output: ${path.relative(ROOT, TOOLS_FILE)}`);
  console.log(`📦 Output: ${path.relative(ROOT, HANDLERS_FILE)}`);
  console.log(`📊 Generated ${operations.length} MCP tools`);
  console.log('');
  console.log('✅ MCP tools generated successfully');
  console.log('─'.repeat(50));
}

if (require.main === module) main();
module.exports = { collectOperations };
