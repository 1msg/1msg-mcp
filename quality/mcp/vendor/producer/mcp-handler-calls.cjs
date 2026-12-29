const BODY_OBJECT_METHODS = new Set([
  'sendButton',
  'sendContact',
  'sendList',
  'sendLocationRequest',
  'sendReaction',
  'sendProduct',
  'sendTemplate',
  'sendCtaUrl',
  'sendSticker',
  'sendAddressMessage',
  'sendOrderDetails',
  'sendPaymentRequest',
  'createUploadMedia',
  'setWhatsappBusinessEncryption',
  'deleteMediaLegacy',
  'blockUser',
  'unblockUser',
  'addTemplate',
  'removeTemplate',
  'updateCallingSettings',
  'initiateCall',
  'setConversationalAutomation',
  'setWebhook',
  'updateMe',
  'createCommerce',
  'createSettings',
  'createGroups',
  'createGroupsGroupId',
  'createFlows',
  'patchFlowsFlowIdAssets',
  'patchFlowsFlowIdMetadata',
]);

const BOOLEAN_PARAMS = new Set(['typingIndicator', 'voice', 'last', 'publish']);

const ENUM_PARAMS = new Set(['mediaType', 'sort']);
/** Preserve the established camel to snake candidates contract while keeping generation independent of runtime providers. */
function camelToSnakeCandidates(name) {
  return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/** Preserve the established open api arg name contract while keeping generation independent of runtime providers. */
function openApiArgName(sdkParamName, operation) {
  const params = operation.parameters || [];
  if (params.some((param) => param.name === sdkParamName)) {
    return sdkParamName;
  }
  const snake = camelToSnakeCandidates(sdkParamName);
  if (params.some((param) => param.name === snake)) {
    return snake;
  }
  return sdkParamName;
}

/** Preserve the established open api param type contract while keeping generation independent of runtime providers. */
function openApiParamType(sdkParamName, operation) {
  const openApiName = openApiArgName(sdkParamName, operation);
  const match = (operation.parameters || []).find(
    (param) => param.name === openApiName || param.name === sdkParamName,
  );
  return match?.schema?.type;
}

/** Preserve the established arg accessor contract while keeping generation independent of runtime providers. */
function argAccessor(paramName, optional, operation) {
  const argsKey = operation ? openApiArgName(paramName, operation) : paramName;
  const schemaType = operation
    ? openApiParamType(paramName, operation)
    : undefined;
  if (
    paramName === 'phone' ||
    schemaType === 'integer' ||
    schemaType === 'number'
  ) {
    return optional
      ? `optionalNumber(args, '${argsKey}')`
      : `requireNumber(args, '${argsKey}')`;
  }
  if (paramName === 'params') {
    return optional
      ? `optionalArray(args, '${argsKey}')`
      : `requireArray(args, '${argsKey}')`;
  }
  if (
    BOOLEAN_PARAMS.has(paramName) ||
    BOOLEAN_PARAMS.has(argsKey) ||
    schemaType === 'boolean'
  ) {
    return optional
      ? `optionalBoolean(args, '${argsKey}')`
      : `requireBoolean(args, '${argsKey}')`;
  }
  if (ENUM_PARAMS.has(paramName)) {
    return optional
      ? `optionalArg(args, '${argsKey}') as never`
      : `requireArg(args, '${argsKey}') as never`;
  }
  return optional
    ? `optionalArg(args, '${argsKey}')`
    : `requireArg(args, '${argsKey}')`;
}

/** Preserve the established path or query param names contract while keeping generation independent of runtime providers. */
function pathOrQueryParamNames(operation) {
  return (operation.parameters || [])
    .filter((param) => param.in === 'path' || param.in === 'query')
    .map((param) => param.name);
}

/** Preserve the established is path or query sdk param contract while keeping generation independent of runtime providers. */
function isPathOrQuerySdkParam(sdkName, operation) {
  const names = pathOrQueryParamNames(operation);
  if (names.includes(sdkName)) {
    return true;
  }
  return names.includes(camelToSnakeCandidates(sdkName));
}

/** Preserve the established emit body object handler contract while keeping generation independent of runtime providers. */
function emitBodyObjectHandler(operation, signature) {
  const { operationId, apiClass } = operation;
  const sdkParams = (signature?.params || []).filter(
    (param) => param.name !== 'initOverrides',
  );
  const bodySdkParam = sdkParams.find(
    (param) =>
      param.name !== 'token' && !isPathOrQuerySdkParam(param.name, operation),
  );
  const prelude = ['const token = client.config.token;'];
  const pathAndQueryNames = pathOrQueryParamNames(operation);

  if (operation.inputSchema.properties?.payload) {
    prelude.push(
      'const bodyArg = (args.payload ?? args) as Record<string, unknown>;',
    );
  } else {
    prelude.push('const bodyArg = pickArgs(args, inputFields);');
    for (const name of pathAndQueryNames) {
      prelude.push(`delete bodyArg['${name}'];`);
    }
  }

  if (operationId === 'sendContact') {
    prelude.push(`if (bodyArg['contact'] && !bodyArg['contacts']) {
      const c = bodyArg['contact'] as Record<string, unknown>;
      const name = typeof c.name === 'string'
        ? { formatted_name: c.name, first_name: String(c.name).split(/\\s+/)[0] }
        : c.name;
      bodyArg['contacts'] = [{
        name,
        phones: c.phone ? [{ phone: String(c.phone), type: 'CELL' }] : undefined,
        emails: c.email ? [{ email: c.email }] : undefined,
        org: c.org,
        urls: c.url ? [{ url: c.url }] : undefined,
      }];
      delete bodyArg['contact'];
    }`);
  }

  if (operationId === 'createUploadMedia') {
    prelude.push(`if (typeof bodyArg['url'] === 'string' && (bodyArg['body'] === undefined || bodyArg['body'] === '')) {
      bodyArg['body'] = bodyArg['url'];
    }`);
  }

  const callArgs = [];
  if (sdkParams.length === 0) {
    return {
      prelude,
      call: `return client.${apiClass}.${operationId}(token, bodyArg as never);`,
    };
  }
  for (const param of sdkParams) {
    if (param.name === 'token') {
      callArgs.push('token');
      continue;
    }
    if (bodySdkParam && param.name === bodySdkParam.name) {
      callArgs.push('bodyArg as never');
      continue;
    }
    prelude.push(
      `const ${param.name} = ${argAccessor(param.name, param.optional, operation)};`,
    );
    callArgs.push(param.name);
  }

  return {
    prelude,
    call: `return client.${apiClass}.${operationId}(${callArgs.join(', ')});`,
  };
}

/** True when the SDK takes a body object that no input field names. */
function hasBodyObject(operation, params) {
  if (!operation.bodySchema) return false;
  const fields = operation.inputSchema?.properties ?? {};
  return params.some(
    /** An SDK parameter that no path, query or input field names. */
    (param) =>
      param.name !== 'token' &&
      !isPathOrQuerySdkParam(param.name, operation) &&
      !(param.name in fields) &&
      !(camelToSnakeCandidates(param.name) in fields),
  );
}

/** Preserve the established fix handler call order contract while keeping generation independent of runtime providers. */
function fixHandlerCallOrder(operation, signature) {
  const { operationId, apiClass } = operation;
  const params =
    signature?.params?.filter((p) => p.name !== 'initOverrides') || [];
  const nonToken = params.filter((p) => p.name !== 'token');

  if (
    BODY_OBJECT_METHODS.has(operationId) ||
    hasBodyObject(operation, params)
  ) {
    return emitBodyObjectHandler(operation, signature);
  }

  if (nonToken.length === 0) {
    return {
      prelude: ['const token = client.config.token;'],
      call: `return client.${apiClass}.${operationId}(token);`,
    };
  }

  if (operationId === 'deleteMedia') return emitDeleteMedia();

  if (operationId === 'sendCarousel') return emitSendCarousel();

  if (operationId === 'sendFlow') return emitSendFlow();

  const pathParamNames = new Set(
    operation.parameters.filter((p) => p.in === 'path').map((p) => p.name),
  );
  const pathFirst = nonToken.some((p) => pathParamNames.has(p.name));

  const prelude = ['const token = client.config.token;'];

  for (const param of nonToken) {
    prelude.push(
      `const ${param.name} = ${argAccessor(param.name, param.optional, operation)};`,
    );
  }
  if (pathFirst) {
    const ordered = pathFirstArguments(nonToken, pathParamNames);
    return {
      prelude,
      call: `return client.${apiClass}.${operationId}(${ordered.join(', ')});`,
    };
  }

  if (operationId === 'sendMessage') {
    return {
      prelude,
      call: 'return client.sendMessage({ body, quotedMsgId, chatId, phone });',
    };
  }

  return {
    prelude,
    call: `return client.${apiClass}.${operationId}(token, ${nonToken.map((p) => p.name).join(', ')});`,
  };
}

/** Emit the established deleteMedia wire argument mapping. */
function emitDeleteMedia() {
  return {
    prelude: [
      'const token = client.config.token;',
      "const mediaId = requireArg(args, 'mediaId');",
    ],
    call: 'return client.messaging.deleteMedia(token, mediaId);',
  };
}

/** Emit the established sendCarousel wire argument mapping. */
function emitSendCarousel() {
  const carouselPrelude = ['const token = client.config.token;'];
  carouselPrelude.push(
    "const cards = optionalArray(args, 'cards') as object[] | undefined;",
  );
  carouselPrelude.push(
    "let params = optionalArray(args, 'params') as object[] | undefined;",
  );
  carouselPrelude.push(
    "if ((!params || params.length === 0) && cards?.length) { params = [{ type: 'CAROUSEL', cards }]; }",
  );
  carouselPrelude.push(
    "if (!params?.length) throw new Error('send_carousel requires cards (2-10) or params with a CAROUSEL component');",
  );
  carouselPrelude.push("const body = optionalArg(args, 'body');");
  carouselPrelude.push("const quotedMsgId = optionalArg(args, 'quotedMsgId');");
  carouselPrelude.push("const chatId = optionalArg(args, 'chatId');");
  carouselPrelude.push("const phone = optionalNumber(args, 'phone');");
  return {
    prelude: carouselPrelude,
    call: 'return client.messaging.sendCarousel(token, params, body, quotedMsgId, chatId, phone);',
  };
}

/** Emit the established sendFlow wire argument mapping. */
function emitSendFlow() {
  const flowPrelude = ['const token = client.config.token;'];
  flowPrelude.push("const body = requireArg(args, 'body');");
  flowPrelude.push("const flowId = requireArg(args, 'flowId');");
  flowPrelude.push("const flowToken = requireArg(args, 'flowToken');");
  flowPrelude.push("const flowCta = requireArg(args, 'flowCta');");
  flowPrelude.push(
    'const header = args.header as Record<string, unknown> | undefined;',
  );
  flowPrelude.push("const footer = optionalArg(args, 'footer');");
  flowPrelude.push('const flowAction = args.flowAction as string | undefined;');
  flowPrelude.push(
    'const flowActionPayload = args.flowActionPayload as object | undefined;',
  );
  flowPrelude.push(
    "const flowMessageVersion = optionalArg(args, 'flowMessageVersion');",
  );
  flowPrelude.push('const mode = args.mode as string | undefined;');
  flowPrelude.push(
    'const flowActionData = args.flowActionData as object | undefined;',
  );
  flowPrelude.push(
    "const flowActionScreen = optionalArg(args, 'flowActionScreen');",
  );
  flowPrelude.push("const quotedMsgId = optionalArg(args, 'quotedMsgId');");
  flowPrelude.push("const chatId = optionalArg(args, 'chatId');");
  flowPrelude.push("const phone = optionalNumber(args, 'phone');");
  return {
    prelude: flowPrelude,
    call: 'return client.messaging.sendFlow(token, body, flowId, flowToken, flowCta, header as never, footer, flowAction as never, flowActionPayload, flowMessageVersion, mode as never, flowActionData, flowActionScreen, quotedMsgId, chatId, phone);',
  };
}

/** Keep path arguments before the authentication token and remaining query/body arguments after it. */
function pathFirstArguments(params, pathNames) {
  const before = [];
  const after = [];
  for (const param of params) {
    if (pathNames.has(param.name)) before.push(param.name);
    else after.push(param.name);
  }
  return [...before, 'token', ...after];
}

module.exports = { fixHandlerCallOrder };
