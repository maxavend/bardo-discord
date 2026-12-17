// babel-preset-expo convierte `import.meta` en un registro de Expo que no
// tiene `env`. El código compartido de la web (Vite) lee `import.meta.env.*`,
// así que antes del preset lo cambiamos por un objeto global que define
// src/core/env-shim.ts (y jest.setup.js en las pruebas).
function importMetaEnvShim({ types: t }) {
  return {
    name: 'bardo-import-meta-env',
    visitor: {
      MemberExpression(path) {
        const { node } = path;
        if (
          t.isMetaProperty(node.object) &&
          node.object.meta.name === 'import' &&
          node.object.property.name === 'meta' &&
          t.isIdentifier(node.property, { name: 'env' }) &&
          !node.computed
        ) {
          path.replaceWith(
            t.logicalExpression(
              '||',
              t.memberExpression(t.identifier('globalThis'), t.identifier('__BARDO_IMPORT_META_ENV__')),
              t.objectExpression([]),
            ),
          );
        }
      },
    },
  };
}

module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    plugins: [importMetaEnvShim],
  };
};
