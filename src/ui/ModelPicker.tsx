import { useRef } from 'react';
import { providerLabels, type ModelList, type ProviderId } from '../service/types.ts';
import { api } from './api.ts';
import { useLoad } from './components.tsx';
import { Picker, type CustomEntry, type PickerOption } from './Picker.tsx';

const MODEL_NAME = /^[A-Za-z0-9][\w.:/@[\]-]{0,99}$/;

const exactName: CustomEntry = {
  action: (t) => `Usar o nome exato “${t}”`,
  problem: (t) => (MODEL_NAME.test(t) ? null : 'Nomes de modelo só têm letras, números e . _ - : / @ [ ].'),
};

export function useModels(provider: ProviderId) {
  const force = useRef(false);
  const { data, error, loading, reload } = useLoad(() => {
    const refresh = force.current;
    force.current = false;
    return api.providerModels(provider, refresh);
  }, [provider]);
  const list: ModelList | null = data?.provider === provider ? data : null;
  const refresh = () => {
    force.current = true;
    reload();
  };
  return { list, error, loading, refresh };
}

export type Models = ReturnType<typeof useModels>;

export function modelLabel(models: Models, model: string) {
  if (!model) return models.list?.defaultLabel ?? '';
  return models.list?.options.find((o) => o.id === model)?.label ?? model;
}

export function ModelPicker({ id, provider, models, value, onChange, inherit }: { id: string; provider: ProviderId; models: Models; value: string; onChange: (model: string) => void; inherit?: string }) {
  const { list, error, loading, refresh } = models;
  const first = inherit ?? list?.defaultLabel;
  const options: PickerOption[] = [
    ...(first ? [{ value: '', label: first }] : []),
    ...(list?.options ?? []).map((m) => ({ value: m.id, label: m.label, hint: m.description || (m.label === m.id ? undefined : m.id), unavailable: m.unavailable })),
  ];
  return (
    <Picker
      id={id}
      label="Modelo"
      options={options}
      value={value}
      onChange={onChange}
      shown={value ? modelLabel(models, value) : first}
      placeholder={loading ? 'Lendo os modelos…' : 'Escolher um modelo'}
      searchPlaceholder={list?.custom ? 'Buscar ou digitar o nome exato' : 'Buscar modelo'}
      custom={list?.custom ? exactName : undefined}
      loading={loading && `Lendo os modelos do ${providerLabels[provider]}…`}
      error={error}
      onRetry={refresh}
      empty="Nenhum modelo para escolher."
      note={
        list && (
          <span className="flex items-start gap-3">
            <span className="min-w-0 flex-1">{list.note}</span>
            {list.source !== 'aliases' && (
              <button type="button" className="shrink-0 cursor-pointer rounded font-medium text-fg hover:underline" onClick={refresh}>
                Atualizar lista
              </button>
            )}
          </span>
        )
      }
    />
  );
}
