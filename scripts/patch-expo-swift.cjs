// Swift 6.4.2 can crash when lowering this unnecessary cast in Expo 58.0.26.
// Exception already conforms to Error; removing the cast preserves behavior.
const fs = require('node:fs');
const path = require('node:path');
const packagePath = require.resolve('expo-modules-core/package.json');
const { version } = require(packagePath);
if (version === '58.0.26') {
  const target = path.join(path.dirname(packagePath), 'ios/Core/Functions/AsyncFunctionDefinition.swift');
  const source = fs.readFileSync(target, 'utf8');
  const original = 'case .failure(let error as any Error):';
  const fixed = 'case .failure(let error):';
  if (source.includes(original)) {
    fs.writeFileSync(target, source.replace(original, fixed));
  } else if (!source.includes(fixed)) {
    throw new Error('Expo Swift compiler workaround needs review.');
  }
}
