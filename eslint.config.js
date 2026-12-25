import js from '@eslint/js'
import ts from 'typescript-eslint'

export default ts.config(js.configs.recommended, ...ts.configs.recommended, {
  rules: { '@typescript-eslint/no-explicit-any': 'off' },
}, {
  files: ['tests/*.mjs'],
  rules: { 'no-undef': 'off' }, // ブラウザ内で動く関数と Node のコードが混ざるため
})
