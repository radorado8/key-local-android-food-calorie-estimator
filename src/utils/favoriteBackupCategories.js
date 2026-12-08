export function restoreFavoriteCategories(currentCategories, items, exportedCategories, categoryLabel) {
  const available = new Map((Array.isArray(exportedCategories) ? exportedCategories : [])
    .filter(category => typeof category?.id === 'string' && typeof category.label === 'string' && category.label.trim())
    .map(category => [category.id, category.label.trim().slice(0, 100)]));
  const result = [...currentCategories];
  const known = new Set(result.map(category => category.id));
  const labels = new Set(result.map(category => category.label));
  let nextNumber = 1;

  for (const item of items) {
    const id = item?.categoryId;
    if (typeof id !== 'string' || !id || known.has(id)) continue;
    let label = available.get(id);
    if (!label) {
      do { label = `${categoryLabel} ${nextNumber++}`; } while (labels.has(label));
    }
    result.push({ id, label });
    known.add(id);
    labels.add(label);
  }

  return result.length === currentCategories.length ? currentCategories : result;
}
