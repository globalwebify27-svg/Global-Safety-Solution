const path = require('path');
const fs = require('fs');

function copyDirSync(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

class CopyPdfkitDataPlugin {
  apply(compiler) {
    compiler.hooks.afterEmit.tap('CopyPdfkitDataPlugin', (compilation) => {
      try {
        const pdfkitPkgPath = require.resolve('pdfkit/package.json');
        const pdfkitDataDir = path.join(path.dirname(pdfkitPkgPath), 'js', 'data');
        const outputPath = compilation.outputOptions?.path || path.join(__dirname, 'dist');
        const destDataDir = path.join(outputPath, 'data');
        copyDirSync(pdfkitDataDir, destDataDir);
      } catch (err) {
        console.warn('[CopyPdfkitDataPlugin] Could not copy pdfkit font data:', err?.message || err);
      }
    });
  }
}

class CopyPrismaEnginePlugin {
  apply(compiler) {
    compiler.hooks.afterEmit.tap('CopyPrismaEnginePlugin', (compilation) => {
      const outputPath = compilation.outputOptions?.path || path.join(__dirname, 'dist');
      const candidateDirs = [
        path.resolve(__dirname, '../../node_modules/.prisma/client'),
        path.resolve(__dirname, 'node_modules/.prisma/client'),
      ];
      for (const dir of candidateDirs) {
        if (!fs.existsSync(dir)) continue;
        for (const file of fs.readdirSync(dir)) {
          if (file.startsWith('libquery_engine-') || file.endsWith('.so.node')) {
            fs.copyFileSync(path.join(dir, file), path.join(outputPath, file));
          }
        }
      }
    });
  }
}

module.exports = function (options) {
  return {
    ...options,
    entry: './src/main.ts',
    output: {
      path: path.join(__dirname, 'dist'),
      filename: 'main.js',
      libraryTarget: 'commonjs2',
    },
    // No externals — everything is bundled into main.js.
    // This makes dist/ fully self-contained for Hostinger deployment.
    externals: [],
    module: {
      ...options.module,
      rules: [
        ...(options.module?.rules || []),
        // Inline pdfkit font data regardless of where node_modules/pdfkit is located
        // (monorepo root node_modules, apps/backend/node_modules, or Hostinger hbuilds).
        {
          test: /[\\/]pdfkit[\\/]js[\\/]pdfkit(\.es)?\.js$/,
          enforce: 'pre',
          use: [
            {
              loader: path.resolve(__dirname, 'pdfkit-font-inline-loader.js'),
            },
          ],
        },
      ],
    },
    plugins: [
      ...(options.plugins || []),
      new CopyPdfkitDataPlugin(),
      new CopyPrismaEnginePlugin(),
    ],
    resolve: {
      ...options.resolve,
    },
    target: 'node',
    node: {
      __dirname: false,
      __filename: false,
    },
    devtool: false,
    performance: false,
    optimization: {
      minimize: false,
    },
  };
};
