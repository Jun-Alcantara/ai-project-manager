import { applyBodyEdits, BodyPatchError } from './body-patch';

/** A description shaped the way specify.md writes them. */
const description = [
  '## Overview',
  '',
  'People who forget their password have no way back into the app.',
  '',
  '## Requirements',
  '',
  '### Asking for a reset',
  '',
  '- Anyone can ask for a reset from the sign-in screen.',
  '- Reset links stay valid until used.',
  '',
  '### Choosing a new password',
  '',
  '- The new password must meet the same rules as at sign-up.',
  '',
  '## Acceptance Criteria',
  '',
  '- [ ] A reset email arrives within a minute',
  '- [ ] The link opens a page where a new password can be set',
  '',
  '## Open Questions',
  '',
  '1. Should a reset link expire after 1 hour or 24 hours?',
  '2. Do we email the user when their password is changed?',
  '3. Do we rate-limit per address or per account?',
].join('\n');

describe('applyBodyEdits', () => {
  describe('applying', () => {
    it('changes only the quoted text and leaves the rest byte-identical', () => {
      const target = '- Reset links stay valid until used.';
      const { text } = applyBodyEdits(description, [
        {
          find: target,
          replace: '- A reset link expires one hour after it is sent.',
        },
      ]);

      const at = description.indexOf(target);
      expect(text.slice(0, at)).toBe(description.slice(0, at));
      expect(
        text.slice(
          at + '- A reset link expires one hour after it is sent.'.length,
        ),
      ).toBe(description.slice(at + target.length));
      expect(text).toContain(
        '- A reset link expires one hour after it is sent.',
      );
      expect(text).not.toContain('stay valid until used');
    });

    it('applies several edits in one call', () => {
      const { text, edits } = applyBodyEdits(description, [
        {
          find: '- Reset links stay valid until used.',
          replace: '- A reset link expires one hour after it is sent.',
        },
        {
          find: '- [ ] A reset email arrives within a minute',
          replace:
            '- [ ] A reset email arrives within a minute\n- [ ] A link older than an hour is refused',
        },
      ]);
      expect(text).toContain('expires one hour after it is sent');
      expect(text).toContain('- [ ] A link older than an hour is refused');
      expect(edits).toHaveLength(2);
    });

    it('deletes when replace is empty', () => {
      const { text } = applyBodyEdits(description, [
        {
          find: '\n3. Do we rate-limit per address or per account?',
          replace: '',
        },
      ]);
      expect(text).not.toContain('rate-limit');
      expect(text).toContain('2. Do we email the user');
    });

    it('adds a line by anchoring on the one before it', () => {
      const anchor = '- [ ] A reset email arrives within a minute';
      const { text } = applyBodyEdits(description, [
        {
          find: anchor,
          replace: `${anchor}\n- [ ] A link older than an hour is refused`,
        },
      ]);
      expect(text).toContain(
        `${anchor}\n- [ ] A link older than an hour is refused`,
      );
    });

    it('drops the Open Questions heading with the last question', () => {
      const { text } = applyBodyEdits(description, [
        {
          find: '\n2. Do we email the user when their password is changed?',
          replace: '',
        },
        {
          find: '\n3. Do we rate-limit per address or per account?',
          replace: '',
        },
        {
          find: '\n\n## Open Questions\n\n1. Should a reset link expire after 1 hour or 24 hours?',
          replace: '',
        },
      ]);
      expect(text).not.toContain('Open Questions');
      expect(
        text.endsWith(
          '- [ ] The link opens a page where a new password can be set',
        ),
      ).toBe(true);
    });
  });

  describe('sequencing', () => {
    it('lets an edit match text an earlier edit created', () => {
      const { text } = applyBodyEdits(description, [
        {
          find: '- Reset links stay valid until used.',
          replace: '- PLACEHOLDER',
        },
        {
          find: '- PLACEHOLDER',
          replace: '- A reset link expires one hour after it is sent.',
        },
      ]);
      expect(text).toContain('expires one hour after it is sent');
      expect(text).not.toContain('PLACEHOLDER');
    });

    it('refuses an edit whose find an earlier edit deleted', () => {
      expect(() =>
        applyBodyEdits(description, [
          {
            find: '- Reset links stay valid until used.',
            replace: '- A reset link expires one hour after it is sent.',
          },
          {
            find: '- Reset links stay valid until used.',
            replace: '- something else',
          },
        ]),
      ).toThrow(/Edit 2 of 2/);
    });
  });

  describe('all-or-nothing', () => {
    it('writes nothing when a later edit fails', () => {
      const edits = [
        {
          find: '- Reset links stay valid until used.',
          replace: '- A reset link expires one hour after it is sent.',
        },
        {
          find: '- [ ] A reset email arrives within a minute',
          replace: '- [ ] A reset email arrives promptly',
        },
        { find: 'text that is not in the body', replace: 'anything' },
      ];
      expect(() => applyBodyEdits(description, edits)).toThrow(BodyPatchError);

      // The original was never mutated, so the first two edits can still land.
      const { text } = applyBodyEdits(description, edits.slice(0, 2));
      expect(text).toContain('expires one hour after it is sent');
    });

    it('names the failing edit on the error', () => {
      try {
        applyBodyEdits(description, [
          { find: '## Overview', replace: '## What this is' },
          { find: 'nope', replace: 'x' },
        ]);
        fail('expected a BodyPatchError');
      } catch (err) {
        expect(err).toBeInstanceOf(BodyPatchError);
        expect((err as BodyPatchError).editIndex).toBe(2);
      }
    });
  });

  describe('rejections', () => {
    it('explains a find that is not there, and says nothing was written', () => {
      expect(() =>
        applyBodyEdits(description, [
          { find: 'no such passage', replace: 'x' },
        ]),
      ).toThrow(
        /Edit 1 of 1[\s\S]*was not found[\s\S]*Nothing was written[\s\S]*"no such passage"/,
      );
    });

    it('points at the near-match line when only whitespace differs', () => {
      expect(() =>
        applyBodyEdits(description, [
          { find: '-  Reset  links stay valid until used.', replace: 'x' },
        ]),
      ).toThrow(/differs from your `find` only in whitespace/);
    });

    it('names the line of the near match', () => {
      const line =
        description
          .split('\n')
          .indexOf('- Reset links stay valid until used.') + 1;
      expect(() =>
        applyBodyEdits(description, [
          { find: '-  Reset  links stay valid until used.', replace: 'x' },
        ]),
      ).toThrow(new RegExp(`passage at line ${line} differs`));
    });

    it('reports the count and every line when a find is ambiguous', () => {
      const body = ['- [ ] one', '- [ ] two', '- [ ] one'].join('\n');
      expect(() =>
        applyBodyEdits(body, [{ find: '- [ ] one', replace: 'x' }]),
      ).toThrow(/appears 2 times \(lines 1, 3\)/);
    });

    it('refuses an empty find and says how to add text instead', () => {
      expect(() =>
        applyBodyEdits(description, [{ find: '', replace: 'x' }]),
      ).toThrow(/`find` is empty[\s\S]*anchor on the line it should follow/);
    });

    it('refuses a no-op', () => {
      expect(() =>
        applyBodyEdits(description, [
          { find: '## Overview', replace: '## Overview' },
        ]),
      ).toThrow(/no-op/);
    });

    it('refuses an empty edit list', () => {
      expect(() => applyBodyEdits(description, [])).toThrow(
        /at least one edit/,
      );
    });

    it('refuses more than fifty edits', () => {
      const many = Array.from({ length: 51 }, (_, i) => ({
        find: `x${i}`,
        replace: `y${i}`,
      }));
      expect(() => applyBodyEdits(description, many)).toThrow(
        /at most 50 edits/,
      );
    });

    it('refuses a patch that would empty the field', () => {
      expect(() =>
        applyBodyEdits('only line', [{ find: 'only line', replace: '' }]),
      ).toThrow(/would leave the field empty[\s\S]*use update_task/);
    });

    it('refuses a non-string find', () => {
      expect(() =>
        applyBodyEdits(description, [
          { find: 42 as unknown as string, replace: 'x' },
        ]),
      ).toThrow(/must be strings/);
    });
  });

  describe('reported metadata', () => {
    it('reports lines in final-text coordinates', () => {
      // The first edit removes two lines above the second edit's target, so a
      // line number carried over from the original would be wrong by two.
      const { edits } = applyBodyEdits(description, [
        {
          find: '## Overview\n\nPeople who forget their password have no way back into the app.\n\n',
          replace: '',
        },
        {
          find: '3. Do we rate-limit per address or per account?',
          replace: '3. Do we rate-limit per address?',
        },
      ]);
      const [, second] = edits;
      const finalLines = applyBodyEdits(description, [
        {
          find: '## Overview\n\nPeople who forget their password have no way back into the app.\n\n',
          replace: '',
        },
        {
          find: '3. Do we rate-limit per address or per account?',
          replace: '3. Do we rate-limit per address?',
        },
      ]).text.split('\n');
      expect(finalLines[second.line - 1]).toBe(
        '3. Do we rate-limit per address?',
      );
    });

    it('counts lines added and removed', () => {
      const { edits } = applyBodyEdits(description, [
        {
          find: '- The new password must meet the same rules as at sign-up.',
          replace: '- One.\n- Two.\n- Three.',
        },
        {
          find: '\n2. Do we email the user when their password is changed?',
          replace: '',
        },
      ]);
      expect(edits[0]).toMatchObject({ linesRemoved: 1, linesAdded: 3 });
      expect(edits[1]).toMatchObject({ linesRemoved: 2, linesAdded: 0 });
    });

    it('marks the changed line in the context excerpt', () => {
      const { edits } = applyBodyEdits(description, [
        {
          find: '- Reset links stay valid until used.',
          replace: '- A reset link expires one hour after it is sent.',
        },
      ]);
      const lines = edits[0].context.split('\n');
      const marked = lines.filter((l) => l.startsWith('>'));
      expect(marked).toHaveLength(1);
      expect(marked[0]).toContain(
        '- A reset link expires one hour after it is sent.',
      );
      expect(lines).toHaveLength(5);
    });

    it('clamps the excerpt at the start of the document', () => {
      const { edits } = applyBodyEdits(description, [
        { find: '## Overview', replace: '## What this is' },
      ]);
      expect(edits[0].context.split('\n')).toHaveLength(3);
      expect(edits[0].context.startsWith('> 1 |')).toBe(true);
    });

    it('truncates a long find in the echo but not in the matching', () => {
      const long = description.slice(0, 250);
      const { edits } = applyBodyEdits(description, [
        { find: long, replace: '## Overview' },
      ]);
      expect(edits[0].truncated).toBe(true);
      expect(edits[0].find.length).toBe(200);
    });

    it('reports before and after sizes', () => {
      const { before, after } = applyBodyEdits(description, [
        {
          find: '\n3. Do we rate-limit per address or per account?',
          replace: '',
        },
      ]);
      expect(before.chars).toBe(description.length);
      expect(after.lines).toBe(before.lines - 1);
    });
  });
});
