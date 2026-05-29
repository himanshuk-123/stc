const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
const path = require('path');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {
  // Explicitly watch node_modules — fixes SHA-1 resolution failure on Windows
  watchFolders: [path.resolve(__dirname, 'node_modules')],
  resolver: {
    // Disable symlinks to prevent Metro getting confused on Windows NTFS
    unstable_enableSymlinks: false,
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
