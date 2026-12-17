import { accountMaterials } from './skill-materials.mjs';
import { skillText } from './skill-text.mjs';
import { visualSkill } from './visual-skill.mjs';
import { copySkill } from './copy-style.mjs';

// Construct one account snapshot per request. Changes to approved work,
// examples or brand rules take effect on the next request, including re-writes.
export function accountSkills({ brand, posts, projects, assets, prompt, layout, references, copyOnly = false }) {
  const account = brand.account;
  const materials = accountMaterials({ account, posts, projects, assets });
  const copy = copySkill({ account, brand, prompt, posts: materials });
  const { guide, ...copySummary } = copy;
  const skills = { copy: copySummary };
  if (copyOnly) return { guide, skills };

  const visual = visualSkill({ account, posts: materials, prompt, layout, references });
  const { profile, guide: examples, ...imageSummary } = visual;
  skills.image = { name: account + '-image', ...imageSummary };
  const imageGuide = [skillText(account, 'image', brand), profile, examples].filter(Boolean).join('\n');
  return { guide, imageGuide, skills };
}
