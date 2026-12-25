import { defineConfig } from 'vite'

// GitHub Pages はサブパス配信なので、相対パスで出力する
// 共有用の画像は絶対 URL が必要なので、GitHub Actions の中ではリポジトリ名から公開先を決める
const [owner, repo] = (process.env.GITHUB_REPOSITORY ?? '').split('/')
const site = repo ? `https://${owner}.github.io/${repo.toLowerCase() === `${owner}.github.io`.toLowerCase() ? '' : `${repo}/`}` : './'

export default defineConfig({
  plugins: [{ name: 'site-url', transformIndexHtml: (html) => html.replaceAll('%SITE_URL%', site) }],
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
  worker: { format: 'es' },
})
