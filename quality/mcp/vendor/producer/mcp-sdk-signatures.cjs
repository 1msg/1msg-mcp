const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** Preserve the established resolve sdk apis dir contract while keeping generation independent of runtime providers. */
function resolveSdkApisDir() {
  const srcDir = path.join(ROOT, 'packages/sdk/src/generated/src/apis');
  if (fs.existsSync(srcDir)) {
    return srcDir;
  }
  const distDir = path.join(ROOT, 'packages/sdk/dist/generated/src/apis');
  if (fs.existsSync(distDir)) {
    return distDir;
  }
  return srcDir;
}

/** Preserve the established parse sdk method signatures contract while keeping generation independent of runtime providers. */
function parseSdkMethodSignatures() {
  const signatures = new Map();
  const sdkApisDir = resolveSdkApisDir();
  if (!fs.existsSync(sdkApisDir)) {
    console.warn(`⚠️  SDK APIs directory not found: ${sdkApisDir}`);
    return signatures;
  }
  const apiFiles = fs
    .readdirSync(sdkApisDir)
    .filter((f) => f.endsWith('Api.ts') || f.endsWith('Api.d.ts'));

  for (const file of apiFiles) {
    const apiClass = file.replace(/Api(?:\.d)?\.ts$/, '');
    const apiKey = apiClass.charAt(0).toLowerCase() + apiClass.slice(1);
    const content = fs.readFileSync(path.join(sdkApisDir, file), 'utf8');
    const ifaceMatch = content.match(
      /export interface \w+ApiInterface \{([\s\S]*?)\n\}/,
    );
    if (!ifaceMatch) {
      continue;
    }
    const ifaceBody = ifaceMatch[1];
    const methodRegex = /^\s+(\w+)\(([^)]*)\):/gm;
    let match;
    while ((match = methodRegex.exec(ifaceBody)) !== null) {
      const methodName = match[1];
      if (methodName.endsWith('Raw') || methodName.endsWith('RequestOpts')) {
        continue;
      }
      const params = match[2]
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
        .map(
          /** Parse SDK parameter names and optionality while preserving signature order. */ (
            p,
          ) => {
            const optional = p.includes('?');
            const name = p.split(':')[0].replace('?', '').trim();
            return { name, optional };
          },
        )
        .filter((p) => p.name !== 'initOverrides');
      signatures.set(methodName, { apiClass: apiKey, params });
    }
  }
  return signatures;
}

module.exports = { parseSdkMethodSignatures };
