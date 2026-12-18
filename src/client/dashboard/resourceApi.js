import { listLibrary, discoverSkills, SKILL_HOSTS } from '../skills.js';
import { readSkillContent } from '../scaffold.js';
import { listMcpLibrary, inventoryMcp, MCP_HOSTS } from '../mcp.js';
import { listPrompts, promptTargets } from '../prompts.js';

function serializeTargets(kind) {
  return promptTargets(kind).map((target) => ({
    host: target.host,
    scope: target.scope,
    label: target.label,
    type: target.type,
  }));
}

/** Read-only resource library model. Mutations continue through the existing
 * skills/mcp/prompts action endpoints so their backup and drift rules stay in
 * one place. */
export function buildResourceLibrary({ store, registry }) {
  const skills = listLibrary(store.home, { registry }).map((skill) => {
    const content = readSkillContent(store.home, skill.name);
    return { ...skill, content: content.ok ? content.content : '' };
  });
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    projectDir: process.cwd(),
    skills: {
      hosts: [...SKILL_HOSTS],
      library: skills,
      discover: discoverSkills({ home: store.home, registry }),
    },
    mcp: {
      hosts: [...MCP_HOSTS],
      library: listMcpLibrary(store.home),
      inventory: inventoryMcp({ home: store.home, projectDir: process.cwd() }),
    },
    prompts: {
      library: listPrompts(store.home),
      targets: {
        rule: serializeTargets('rule'),
        command: serializeTargets('command'),
      },
    },
  };
}
