// Metro de Bardo para iPhone.
// - Código compartido con la web: `@bardo/shared/<ruta>` → activity-app/src/<ruta>.
//   Solo módulos puros (sin CSS, DOM, Discord SDK ni shadcn); ver ARCHITECTURE.md.
// - Los paquetes que deben existir una sola vez (React, RN, Reanimated, Expo…)
//   se resuelven siempre desde apps/mobile/node_modules, aunque el import venga
//   de un archivo de activity-app (que usa otra versión de React).
// - withUniwindConfig debe ser el envoltorio más externo.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

const projectRoot = __dirname;
const repoRoot = path.resolve(projectRoot, '../..');
const sharedRoot = path.resolve(repoRoot, 'activity-app/src');
const serverSharedRoot = path.resolve(repoRoot, 'src');
const mobileModules = path.resolve(projectRoot, 'node_modules');

const config = getDefaultConfig(projectRoot);

// activity-app/src importa también ROOT/src/meeting-time.js (puro).
config.watchFolders = [...(config.watchFolders || []), sharedRoot, serverSharedRoot];
config.resolver.nodeModulesPaths = [mobileModules];
// Nunca empaquetar node_modules de la web ni del Worker, ni builds de la web.
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
config.resolver.blockList = [
  new RegExp(`^${escape(path.join(repoRoot, 'activity-app', 'node_modules'))}[\\\\/].*`),
  new RegExp(`^${escape(path.join(repoRoot, 'activity-app', 'dist'))}[\\\\/].*`),
  new RegExp(`^${escape(path.join(repoRoot, 'node_modules'))}[\\\\/].*`),
  new RegExp(`^${escape(path.join(repoRoot, 'apps', 'desktop'))}[\\\\/].*`),
];

const SHARED = '@bardo/shared/';
const SINGLETON = /^(react|react-dom|react-native|scheduler|react-native-reanimated|react-native-worklets|react-native-gesture-handler|react-native-svg|expo|expo-[^/]+|@expo\/[^/]+|platejs|@platejs\/[^/]+)(\/.*)?$/;
const fromMobile = { originModulePath: path.join(projectRoot, 'package.json') };

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith(SHARED)) {
    return context.resolveRequest(context, path.join(sharedRoot, moduleName.slice(SHARED.length)), platform);
  }
  if (SINGLETON.test(moduleName) && !context.originModulePath.startsWith(projectRoot)) {
    return context.resolveRequest({ ...context, ...fromMobile }, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = withUniwindConfig(config, {
  cssEntryFile: './src/global.css',
  dtsFile: './src/uniwind-types.d.ts',
});
