const fs = require('node:fs');
const path = require('node:path');
const { withAppDelegate } = require('expo/config-plugins');

// La primera onda corre en Swift mientras se carga el bundle de React Native.
function configureLaunch(contents, project) {
  const anchor = 'class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {';
  if (!contents.includes(anchor)) throw new Error('Falta ReactNativeDelegate para la animación inicial de Bardo.');
  const template = fs.readFileSync(path.join(__dirname, 'LaunchView.swift'), 'utf8').trim();
  const block = '  // BEGIN BardoLaunch\n  ' + template + '\n  // END BardoLaunch';
  if (!contents.includes('import Lottie')) contents = 'import Lottie\n' + contents;
  contents = contents.includes('  // BEGIN BardoLaunch')
    ? contents.replace(/  \/\/ BEGIN BardoLaunch[\s\S]*?  \/\/ END BardoLaunch/, block)
    : contents.replace(anchor, anchor + '\n' + block);

  for (const theme of ['Light', 'Dark']) {
    const file = 'bardo-' + theme.toLowerCase() + '.json';
    const dir = path.join(project, 'Images.xcassets', 'BardoLaunch' + theme + '.dataset');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(__dirname, '../assets/motion', file), path.join(dir, file));
    fs.writeFileSync(path.join(dir, 'Contents.json'), JSON.stringify({
      data: [{ idiom: 'universal', filename: file }],
      info: { author: 'xcode', version: 1 },
    }, null, 2) + '\n');
  }
  return contents;
}

module.exports = config => withAppDelegate(config, mod => {
  const { path: file, contents } = mod.modResults;
  mod.modResults.contents = configureLaunch(contents, path.dirname(file));
  return mod;
});
module.exports.configureLaunch = configureLaunch;
