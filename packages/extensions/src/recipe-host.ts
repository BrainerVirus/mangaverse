// Narrow entry for the recipe runtime host. Loaded dynamically only when the install table
// actually holds a recipe, so non-recipe routes do not pull the extension UI or recipe SDK.
export { RECIPE_DEFAULT_RATE_LIMIT_RPM, markProviderUnavailable } from './core/index.js';
export { createRecipeIdentityMapping } from './recipe-identity.js';
export {
  createRecipeProvider,
  recipeDiscoverGenres,
  recipeDiscoverSections,
} from './recipe-provider.js';
export { createRecipeRuntimeHost, type RecipeRuntimeHost } from './recipe-runtime-host.js';
