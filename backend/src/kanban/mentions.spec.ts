import { mentionsAi, mentionedUserIds, toExcerpt } from './mentions';

const JUN = '49c2c8d4-6ffe-41b5-b617-29a49f4eeb96';
const OTHER = '11111111-2222-3333-4444-555555555555';

describe('mentionsAi', () => {
  it('fires on a plain mention', () => {
    expect(mentionsAi('@ai what does this do?')).toBe(true);
    expect(mentionsAi('Hey @ai, take a look')).toBe(true);
    expect(mentionsAi('@AI')).toBe(true);
  });

  it('ignores anything that only looks like one', () => {
    expect(mentionsAi('we should use ai for this')).toBe(false);
    expect(mentionsAi('mail me at jun@aim.com')).toBe(false);
    expect(mentionsAi('@aider is a different tool')).toBe(false);
    expect(mentionsAi('see docs/@ai')).toBe(false);
  });

  it('does not fire on a person whose name starts with ai', () => {
    // The display text of a person mention must never summon the AI.
    expect(mentionsAi(`[@Aisha Khan](#mention-${JUN}) can you check?`)).toBe(
      false,
    );
  });

  it('still fires when a person is mentioned alongside it', () => {
    expect(mentionsAi(`[@Jun](#mention-${JUN}) and @ai please look`)).toBe(true);
  });
});

describe('mentionedUserIds', () => {
  it('pulls every distinct id out, in order', () => {
    const content = `[@Jun](#mention-${JUN}) and [@Sam](#mention-${OTHER})`;
    expect(mentionedUserIds(content)).toEqual([JUN, OTHER]);
  });

  it('does not repeat someone mentioned twice', () => {
    const content = `[@Jun](#mention-${JUN}) ... [@Jun](#mention-${JUN})`;
    expect(mentionedUserIds(content)).toEqual([JUN]);
  });

  it('ignores an ordinary link and a bare @name', () => {
    expect(mentionedUserIds('[@Jun](https://example.com) @jun')).toEqual([]);
  });

  it('ignores a mention link whose id is not a uuid', () => {
    expect(mentionedUserIds('[@Jun](#mention-not-a-uuid)')).toEqual([]);
  });
});

describe('toExcerpt', () => {
  it('keeps the name a mention shows and drops the link', () => {
    expect(toExcerpt(`[@Jun](#mention-${JUN}) can you look at this?`)).toBe(
      '@Jun can you look at this?',
    );
  });

  it('flattens markdown furniture into a readable line', () => {
    expect(toExcerpt('## Heading\n\n- **bold** item\n- [a link](/x)')).toBe(
      'Heading bold item a link',
    );
  });

  it('names images and code rather than inlining them', () => {
    expect(toExcerpt('before ![shot](/u/1.png) after')).toBe(
      'before [image] after',
    );
    expect(toExcerpt('look: ```js\nconst a = 1;\n```')).toBe('look: [code]');
  });

  it('truncates with an ellipsis', () => {
    expect(toExcerpt('a'.repeat(200))).toHaveLength(140);
    expect(toExcerpt('a'.repeat(200)).endsWith('…')).toBe(true);
  });
});
