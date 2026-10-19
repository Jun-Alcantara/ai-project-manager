import {
  TEMPLATE_VARIABLES,
  listTemplateVariables,
  resolveTemplate,
} from './template-variables';

describe('template variables', () => {
  it('lists the board variables alongside the project ones', () => {
    const keys = listTemplateVariables().map((v) => v.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'projectName',
        'workspaceRoot',
        'boardName',
        'repositories',
      ]),
    );
    expect(keys).toHaveLength(Object.keys(TEMPLATE_VARIABLES).length);
  });

  it('fills every known placeholder', () => {
    expect(
      resolveTemplate(
        'Board {{boardName}} of {{projectName}} at {{workspaceRoot}}:\n{{repositories}}',
        {
          projectName: 'Acme',
          boardName: 'Web',
          workspaceRoot: '/ws/boards/b1',
          repositories: 'api → acme/api\nweb → acme/web',
        },
      ),
    ).toBe(
      'Board Web of Acme at /ws/boards/b1:\napi → acme/api\nweb → acme/web',
    );
  });

  it('leaves an unknown or unsupplied placeholder as written', () => {
    expect(resolveTemplate('{{nope}} {{boardName}}', {})).toBe(
      '{{nope}} {{boardName}}',
    );
  });

  it('never writes "undefined" for a key present without a value', () => {
    expect(resolveTemplate('[{{boardName}}]', { boardName: undefined })).toBe(
      '[{{boardName}}]',
    );
  });

  it('does not resolve inherited object keys', () => {
    expect(resolveTemplate('{{toString}}', {})).toBe('{{toString}}');
  });
});
