// La integración corre dentro de CocoaPods para usar su propia versión de xcodeproj.
const { withPodfile } = require('expo/config-plugins');

module.exports = config => withPodfile(config, mod => {
  const hook = "require_relative '../plugins/recording_activity'";
  if (!mod.modResults.contents.includes(hook)) {
    mod.modResults.contents = hook + '\n' + mod.modResults.contents;
  }
  return mod;
});
