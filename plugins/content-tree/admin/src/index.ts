import { FolderPanel } from './components/cm/FolderPanel';
import { MoveToFolderBulkAction } from './components/cm/MoveToFolderBulkAction';
import { Initializer } from './components/Initializer';
import { PluginIcon } from './components/PluginIcon';
import { PERMISSIONS } from './constants';
import { PLUGIN_ID } from './pluginId';

export default {
  register(app: any) {
    app.addMenuLink({
      to: `plugins/${PLUGIN_ID}`,
      icon: PluginIcon,
      intlLabel: {
        id: `${PLUGIN_ID}.plugin.name`,
        defaultMessage: 'Content Tree',
      },
      permissions: PERMISSIONS.read,
      position: 2,
      Component: () => import('./pages/App').then((mod) => ({ default: mod.App })),
    });

    // Settings → Content Tree → Configuration, shown to roles with the settings permission.
    app.createSettingSection(
      {
        id: PLUGIN_ID,
        intlLabel: { id: `${PLUGIN_ID}.settings.section`, defaultMessage: 'Content Tree' },
      },
      [
        {
          id: `${PLUGIN_ID}-configuration`,
          to: PLUGIN_ID,
          intlLabel: { id: `${PLUGIN_ID}.settings.link`, defaultMessage: 'Configuration' },
          permissions: PERMISSIONS.settings,
          Component: () =>
            import('./pages/SettingsPage').then((mod) => ({ default: mod.ProtectedSettingsPage })),
        },
      ]
    );

    app.registerPlugin({
      id: PLUGIN_ID,
      initializer: Initializer,
      isReady: false,
      name: PLUGIN_ID,
    });
  },

  bootstrap(app: any) {
    const contentManager = app.getPlugin('content-manager');
    if (contentManager?.apis) {
      contentManager.apis.addEditViewSidePanel([FolderPanel]);
      contentManager.apis.addBulkAction([MoveToFolderBulkAction]);
    }
  },

  async registerTrads({ locales }: { locales: string[] }) {
    return Promise.all(
      locales.map(async (locale) => {
        try {
          const { default: data } = await import(`./translations/${locale}.json`);
          // The admin merges plugin translations as-is, so keys are prefixed with the plugin id
          // here to match `getTranslation()`.
          const prefixed = Object.fromEntries(
            Object.entries(data as Record<string, string>).map(([key, value]) => [
              `${PLUGIN_ID}.${key}`,
              value,
            ])
          );
          return { data: prefixed, locale };
        } catch {
          return { data: {}, locale };
        }
      })
    );
  },
};
