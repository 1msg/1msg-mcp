const { camelToSnake } = require('./mcp-names.cjs');

const TAG_TO_API = {
  Profile: 'profile',
  Messaging: 'messaging',
  Users: 'users',
  Groups: 'groups',
  Flows: 'flows',
  Templates: 'templates',
  Channel: 'channel',
  Catalog: 'catalog',
  Webhooks: 'webhooks',
  Calling: 'calling',
};
/** Preserve the established resolve ref contract while keeping generation independent of runtime providers. */
function resolveRef(spec, ref) {
  if (!ref || !ref.startsWith('#/')) {
    return ref;
  }
  const parts = ref.slice(2).split('/');
  let node = spec;
  for (const part of parts) {
    node = node?.[part];
  }
  return node;
}

/** Preserve the established resolve schema contract while keeping generation independent of runtime providers. */
function resolveSchema(spec, schema) {
  if (!schema) {
    return { type: 'object', properties: {}, additionalProperties: true };
  }
  if (schema.$ref) {
    return resolveSchema(spec, resolveRef(spec, schema.$ref));
  }
  if (schema.allOf) {
    const merged = { type: 'object', properties: {}, required: [] };
    for (const part of schema.allOf) {
      const resolved = resolveSchema(spec, part);
      merged.properties = {
        ...merged.properties,
        ...(resolved.properties || {}),
      };
      merged.required = [
        ...new Set([...(merged.required || []), ...(resolved.required || [])]),
      ];
      if (resolved.description) {
        merged.description = resolved.description;
      }
    }
    return merged;
  }
  return schema;
}

/** Preserve the established merge parameters contract while keeping generation independent of runtime providers. */
function mergeParameters(spec, pathItemParams, operationParams) {
  const byKey = new Map();
  for (const param of [...(pathItemParams || []), ...(operationParams || [])]) {
    const resolved = param.$ref ? resolveRef(spec, param.$ref) : param;
    if (!resolved || resolved.name === 'token') {
      continue;
    }
    byKey.set(`${resolved.in}:${resolved.name}`, resolved);
  }
  return [...byKey.values()];
}

/** Preserve the established pick request body schema contract while keeping generation independent of runtime providers. */
function pickRequestBodySchema(spec, requestBody) {
  if (!requestBody) {
    return null;
  }
  const content = requestBody.content || {};
  const preferredOrder = [
    'application/json',
    'application/x-www-form-urlencoded',
    'multipart/form-data',
    ...Object.keys(content),
  ];
  const seen = new Set();
  const schemas = [];
  for (const key of preferredOrder) {
    if (seen.has(key) || !content[key]?.schema) {
      continue;
    }
    seen.add(key);
    schemas.push(resolveSchema(spec, content[key].schema));
  }
  if (schemas.length === 0) {
    return null;
  }
  return schemas.reduce((acc, schema) => mergeResolvedSchemas(acc, schema));
}

/** Preserve the established is empty schema node contract while keeping generation independent of runtime providers. */
function isEmptySchemaNode(node) {
  return !node || (typeof node === 'object' && Object.keys(node).length === 0);
}

/** Preserve the established merge prop schema contract while keeping generation independent of runtime providers. */
function mergePropSchema(preferred, fallback) {
  if (!preferred) {
    return fallback;
  }
  if (!fallback) {
    return preferred;
  }
  const merged = { ...fallback, ...preferred };
  if (!preferred.description && fallback.description) {
    merged.description = fallback.description;
  }
  if (isEmptySchemaNode(preferred.items) && fallback.items) {
    merged.items = fallback.items;
  }
  if (!preferred.example && fallback.example) {
    merged.example = fallback.example;
  }
  if (
    (!preferred.properties || Object.keys(preferred.properties).length === 0) &&
    fallback.properties
  ) {
    merged.properties = fallback.properties;
  }
  return merged;
}

/** Preserve the established merge resolved schemas contract while keeping generation independent of runtime providers. */
function mergeResolvedSchemas(preferred, fallback) {
  if (!preferred) {
    return fallback;
  }
  if (!fallback) {
    return preferred;
  }
  const names = new Set([
    ...Object.keys(preferred.properties || {}),
    ...Object.keys(fallback.properties || {}),
  ]);
  const properties = {};
  for (const name of names) {
    properties[name] = mergePropSchema(
      preferred.properties?.[name],
      fallback.properties?.[name],
    );
  }
  return {
    ...fallback,
    ...preferred,
    properties,
    required: [
      ...new Set([...(preferred.required || []), ...(fallback.required || [])]),
    ],
    description: preferred.description || fallback.description,
  };
}

/** Preserve the established build input schema contract while keeping generation independent of runtime providers. */
function buildInputSchema(spec, parameters, bodySchema) {
  const properties = {};
  const required = [];

  for (const param of parameters) {
    const schema = resolveSchema(spec, param.schema || { type: 'string' });
    properties[param.name] = {
      ...schema,
      description: param.description || schema.description,
    };
    if (param.required) {
      required.push(param.name);
    }
  }

  if (bodySchema) mergeBodyInput(spec, bodySchema, { properties, required });

  const schema = {
    type: 'object',
    properties,
    additionalProperties: false,
  };
  if (required.length > 0) {
    schema.required = required;
  }
  return schema;
}

/** Preserve the established collect operations contract while keeping generation independent of runtime providers. */
function collectOperations(spec) {
  const operations = [];
  for (const [, pathItem] of Object.entries(spec.paths || {})) {
    const pathLevelParams = pathItem.parameters || [];
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const operation = pathItem[method];
      if (!operation?.operationId) {
        continue;
      }
      const tag = operation.tags?.[0] || 'Messaging';
      const parameters = mergeParameters(
        spec,
        pathLevelParams,
        operation.parameters,
      );
      const bodySchema = pickRequestBodySchema(spec, operation.requestBody);
      const inputSchema = buildInputSchema(spec, parameters, bodySchema);
      // Preserve the existing MCP numeric-ID convenience; the handler serializes it
      // through requireArg before the SDK sees the wire-level string identifier.
      if (
        operation.operationId === 'deleteMedia' &&
        inputSchema.properties.mediaId
      ) {
        inputSchema.properties.mediaId.type = ['string', 'number'];
      }
      operations.push({
        operationId: operation.operationId,
        toolName: camelToSnake(operation.operationId),
        summary: operation.summary || operation.operationId,
        description:
          operation.description || operation.summary || operation.operationId,
        tag,
        apiClass: TAG_TO_API[tag] || 'messaging',
        parameters,
        bodySchema,
        inputSchema,
      });
    }
  }
  operations.sort((a, b) => a.operationId.localeCompare(b.operationId));
  return operations;
}

/** Merge body fields after path/query fields while preserving required-field deduplication and payload fallback. */
function mergeBodyInput(spec, bodySchema, target) {
  const { properties, required } = target;

  const resolvedBody = resolveSchema(spec, bodySchema);
  const bodyProps = resolvedBody.properties || {};
  for (const [name, propSchema] of Object.entries(bodyProps)) {
    if (properties[name]) {
      continue;
    }
    properties[name] = resolveSchema(spec, propSchema);
  }
  for (const name of resolvedBody.required || []) {
    if (!required.includes(name)) {
      required.push(name);
    }
  }
  if (
    resolvedBody.additionalProperties === true &&
    Object.keys(bodyProps).length === 0
  ) {
    properties.payload = {
      type: 'object',
      additionalProperties: true,
      description: 'Request body payload',
    };
  }
}

module.exports = { collectOperations };
