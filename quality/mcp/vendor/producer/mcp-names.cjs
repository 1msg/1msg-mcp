/** Preserve the established camel to snake contract while keeping generation independent of runtime providers. */
function camelToSnake(value) {
  return value
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase();
}

module.exports = { camelToSnake };
