// @ts-check

export { compileRecipe, compileCompositeToSideData, compilePatchToSideData } from "./compiler.mjs";
export {
  BUILTIN_RECIPES,
  clearRuntimeRecipes,
  hasAnyRegisteredRecipeForProp,
  hasPotentialRecipeForRecord,
  hasRegisteredRecipeFor,
  listRegisteredRecipes,
  matchRecipe,
  pickBestMatchingRecipe,
  registerRuntimeRecipes,
  resolveEffectiveAutomation,
  setWorldCustomRecipes,
  unregisterRuntimeRecipes,
} from "./registry.mjs";
export {
  VALID_ACTIVITY_KINDS,
  VALID_BUFF_CHANGE_KINDS,
  VALID_RECIPE_PRIORITIES,
  VALID_RECIPE_TEMPLATES,
  deriveRecipeId,
  validateRecipe,
  validateRecipeList,
} from "./validator.mjs";
