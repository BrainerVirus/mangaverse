import { extensionsQueryKeys } from '@app/extensions';
import { PageContainer, PageHeader, SettingRow, SettingsSection, Switch } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { LocalDataHandle } from '@/data/local-data-handle';
import { LocaleScope } from '@/i18n/LocaleScope.js';
import { currentAppChannel } from '@/lib/app-channel.js';
import { developerModeQueryOptions, saveDeveloperMode } from '@/lib/developer-mode.js';
import { setRequestRecording } from '@/lib/recipe-request-log.js';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';

import { LocalRecipe } from './LocalRecipe.js';
import { RequestLog } from './RequestLog.js';

function useDeveloperMode(db: LocalDataHandle | null) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const saved = useQuery({ ...developerModeQueryOptions(db!), enabled: db !== null });
  const saving = useMutation({
    mutationFn: async (isOn: boolean) => {
      await saveDeveloperMode(db!, isOn);
      setRequestRecording(isOn);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: developerModeQueryOptions(db!).queryKey });
      // The store shows drafts, or stops.
      await queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
    },
    meta: {
      feedback: {
        surface: 'toast',
        message: t({ id: 'developer.saveFailed', message: 'Could not change developer mode.' }),
      },
    },
  });
  return {
    isReady: db !== null && saved.data !== undefined && !saving.isPending,
    isOn: saving.isPending ? saving.variables : saved.data === true,
    turn: saving.mutate,
  };
}

function LocalizedDeveloperPage() {
  const { t } = useLingui();
  const db = useLocalDb();
  const isOpen = useLocalDbStatus() === 'ready';
  const { isReady, isOn, turn } = useDeveloperMode(isOpen ? db : null);
  const title = t({ id: 'developer.title', message: 'Developer mode' });
  return (
    <PageContainer variant="read">
      {/* check-deploy-config.mjs looks for this id: it must not be in the stable site. */}
      <section
        aria-label={title}
        className="flex flex-col gap-4"
        data-testid="mangaverse-developer-tools"
      >
        <PageHeader
          title={title}
          description={t({
            id: 'developer.description',
            message: 'For people who write sources. Reading works the same with it on or off.',
          })}
        />
        <SettingsSection title={title}>
          <SettingRow
            label={t({ id: 'developer.toggle', message: 'Turn on developer mode' })}
            description={
              currentAppChannel() === 'nightly'
                ? t({
                    id: 'developer.toggle.nightly',
                    message: 'Also shows draft sources in the store. Only on this device.',
                  })
                : t({ id: 'developer.toggle.stable', message: 'Only on this device.' })
            }
          >
            <Switch checked={isOn} disabled={!isReady} onCheckedChange={(next) => turn(next)} />
          </SettingRow>
        </SettingsSection>
        {isOn ? (
          <>
            <LocalRecipe db={isOpen ? db : null} />
            <RequestLog />
          </>
        ) : null}
      </section>
    </PageContainer>
  );
}

export function DeveloperPage() {
  return (
    <LocaleScope>
      <LocalizedDeveloperPage />
    </LocaleScope>
  );
}
