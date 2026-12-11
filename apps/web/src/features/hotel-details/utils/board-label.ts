/** Preserve supplier wording while making identifiers such as Breakfast_For_2 readable. */
export function boardLabel(mealType?: string) {
  return mealType?.replaceAll('_', ' ');
}
