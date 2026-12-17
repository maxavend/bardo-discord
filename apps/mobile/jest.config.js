// Pruebas unitarias de Bardo para iPhone (jest-expo, preset iOS).
// El código compartido con la web se importa como en Metro: @bardo/shared/<ruta>.
const path = require('path');

const mobile = __dirname;
const shared = path.resolve(mobile, '../../activity-app/src');

module.exports = {
  preset: 'jest-expo/ios',
  rootDir: mobile,
  setupFiles: ['<rootDir>/jest.setup.js'],
  // Los archivos de activity-app y de src/ (raíz) resuelven paquetes desde aquí.
  moduleDirectories: ['node_modules', '<rootDir>/node_modules'],
  // .spec.ts: el `node --test` de la raíz descubre *.test.ts y no debe correr estas pruebas.
  testMatch: ['<rootDir>/tests/**/*.spec.ts', '<rootDir>/tests/**/*.spec.tsx'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@bardo/shared/(.*)$': `${shared}/$1`,
    // Un solo React aunque el archivo venga de activity-app.
    '^react$': '<rootDir>/node_modules/react',
    '^@babel/runtime/(.*)$': '<rootDir>/node_modules/@babel/runtime/$1',
    '^react/(.*)$': '<rootDir>/node_modules/react/$1',
  },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|react-native-svg|uniwind|sonner-native|react-native-sortables|lucide-react-native|platejs|@platejs/.*)',
  ],
};
