import path from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { defineConfig, loadEnv } from '@rsbuild/core'
import { pluginReact } from '@rsbuild/plugin-react'
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss'

import { parseChangelog } from './src/features/canvas/lib/release'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const versionPath = path.resolve(__dirname, './src/features/canvas/VERSION')
const changelogPath = path.resolve(
  __dirname,
  './src/features/canvas/CHANGELOG.md'
)

export default defineConfig(({ envMode }) => {
  const env = loadEnv({ mode: envMode, prefixes: ['VITE_'] })
  const canvasVersion = readFileSync(versionPath, 'utf8').trim()
  const canvasChangelog = readFileSync(changelogPath, 'utf8')

  return {
    plugins: [pluginReact(), pluginTailwindcss({ optimize: false })],
    source: {
      entry: {
        index: './src/main.tsx',
      },
      define: {
        ...env.publicVars,
        __APP_VERSION__: JSON.stringify(canvasVersion || 'dev'),
        __APP_RELEASES__: JSON.stringify(parseChangelog(canvasChangelog)),
      },
    },
    server: {
      // Re-evaluate define when changelog/version notes change in dev.
      watchFiles: [{ paths: [changelogPath, versionPath], type: 'reload' }],
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@canvas': path.resolve(__dirname, './src/features/canvas'),
        '@tauri-apps/plugin-clipboard-manager': path.resolve(
          __dirname,
          './node_modules/@tauri-apps/plugin-clipboard-manager/dist-js/index.js'
        ),
        react: path.resolve(__dirname, './node_modules/react'),
        'react-dom': path.resolve(__dirname, './node_modules/react-dom'),
        'react/jsx-runtime': path.resolve(__dirname, './node_modules/react/jsx-runtime.js'),
        'react/jsx-dev-runtime': path.resolve(__dirname, './node_modules/react/jsx-dev-runtime.js'),
        // Keep the Node sql.js build out of the browser graph (avoids __filename/__dirname warnings).
        'sql.js/dist/sql-wasm.js': path.resolve(
          __dirname,
          './node_modules/sql.js/dist/sql-wasm-browser.js',
        ),
      },
    },
    tools: {
      rspack: (config, { rspack }) => {
        config.resolve ??= {}
        config.resolve.fallback = {
          ...(config.resolve.fallback || {}),
          fs: false,
          path: false,
          crypto: false,
          module: false,
          'node:fs': false,
          'node:module': false,
          'node:path': false,
          'node:crypto': false,
        }
        config.node = {
          ...(typeof config.node === 'object' && config.node ? config.node : {}),
          __filename: true,
          __dirname: true,
        }
        config.ignoreWarnings = [
          ...(Array.isArray(config.ignoreWarnings) ? config.ignoreWarnings : []),
          {
            module: /sql\.js/,
            message: /__filename|__dirname/,
          },
        ]
        // sql.js embeds a Node branch with require("node:fs"); ignore node: URIs in the browser graph.
        config.plugins = [
          ...(config.plugins || []),
          new rspack.IgnorePlugin({
            resourceRegExp: /^node:/,
          }),
        ]
        config.module ??= { rules: [] }
        config.module.rules = [
          ...(config.module.rules || []),
          {
            resourceQuery: /raw/,
            type: 'asset/source',
          },
        ]
        config.optimization ??= {}
        config.optimization.splitChunks = {
          ...(typeof config.optimization.splitChunks === 'object'
            ? config.optimization.splitChunks
            : {}),
          cacheGroups: {
            ...((config.optimization.splitChunks as { cacheGroups?: object })
              ?.cacheGroups || {}),
            tauri: {
              name: 'tauri',
              test: /[\\/]node_modules[\\/]@tauri-apps[\\/]/,
              chunks: 'all',
              priority: 20,
            },
          },
        }
        return config
      },
    },
    output: {
      // CJK character maps used when extracting text from PDF attachments.
      copy: [{ from: './node_modules/pdfjs-dist/cmaps', to: 'pdfjs/cmaps' }],
    },
    html: {
      template: './index.html',
    },
    server: {
      port: 1420,
      strictPort: true,
    },
  }
})
