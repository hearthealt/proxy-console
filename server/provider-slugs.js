import { requireThat } from './errors.js';

const pattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function validateSlug(slug) {
  requireThat(typeof slug === 'string' && slug.length <= 32 && pattern.test(slug), '地址标识需以小写字母开头，只能包含小写字母、数字和连字符，最多 32 位');
  return slug;
}

export function nextSlug(type, providers) {
  const used = new Set(providers.flatMap(p => [p.slug, p.id]));
  let slug = type, suffix = 2;
  while (used.has(slug)) slug = `${type}-${suffix++}`;
  return slug;
}

// 旧数据仅补充地址标识，保持渠道 ID、凭据和密钥权限关联不变。
export function migrateSlugs(providers) {
  let changed = false;
  const assigned = new Set();
  for (const p of providers) {
    if (!p.slug) { p.slug = nextSlug(p.type, providers); changed = true; }
    validateSlug(p.slug);
    requireThat(!assigned.has(p.slug) && !providers.some(other => other.id === p.slug), '渠道地址标识存在冲突', 500);
    assigned.add(p.slug);
  }
  return changed;
}
