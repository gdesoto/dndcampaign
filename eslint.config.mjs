// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt(
  // Nuxt ignores every `**/public` folder for its static dir; lint the app's public routes and components.
  { ignores: ['!app/**/public'] },
  {
    name: 'project-overrides',
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    }
  }
)
