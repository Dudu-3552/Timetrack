// Compila a interface React (src/main.jsx) em ../app/app.js e ../app/app.css (esbuild).
//   npm run build   -> uma vez        npm run dev   -> recompila ao salvar
import * as esbuild from 'esbuild';

const opcoes = {
  entryPoints: ['src/main.jsx'],
  bundle: true,
  minify: true,
  sourcemap: true,
  target: ['es2020', 'chrome90', 'firefox90', 'safari14'],
  jsx: 'automatic',
  outfile: '../app/app.js',
  loader: { '.jsx': 'jsx' },
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info'
};

if (process.argv.includes('--watch')) {
  const ctx = await esbuild.context(opcoes);
  await ctx.watch();
  console.log('Observando alterações em src/… (Ctrl+C para sair)');
} else {
  await esbuild.build(opcoes);
}
