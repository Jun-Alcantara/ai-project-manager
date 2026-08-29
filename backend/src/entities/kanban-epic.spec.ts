import { EPIC_COLORS, isEpicColor } from './kanban-epic.entity';

/**
 * Three places have to agree on this list: the column's default, the client's
 * class map in `lib/kanban-epics.ts`, and the enum both kanban tool schemas
 * publish to agents. Pinning it here makes a change to one of them loud.
 */
describe('epic colours', () => {
  it('is the palette the client and the tool schemas were written against', () => {
    expect([...EPIC_COLORS]).toEqual([
      'slate',
      'violet',
      'blue',
      'cyan',
      'green',
      'amber',
      'orange',
      'pink',
    ]);
  });

  it('accepts a colour from the palette', () => {
    expect(isEpicColor('violet')).toBe(true);
  });

  it('rejects anything else, including a raw hex an agent might invent', () => {
    expect(isEpicColor('#ff0000')).toBe(false);
    expect(isEpicColor('purple')).toBe(false);
    expect(isEpicColor('')).toBe(false);
  });
});
