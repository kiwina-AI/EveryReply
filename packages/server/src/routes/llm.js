// The AI provider settings: the running configuration with the provider state,
// the provider form, and its save into the settings file. A save takes effect at
// the next start; each written name's platform fingerprint is recorded.
import { t } from '../../../core/src/strings.js';
import { servicesOf } from '../services/index.js';
import { bodyObject } from '../services/request-shape.js';
import { llmStatusView, llmConfigView } from '../services/llm-view.js';
import { planSave } from '../services/llm-form.js';
import { shownAddress } from '../services/pricing.js';
import { nextStartEnv, readOver, writeOver, fingerprint, OVER_SETTING } from '../services/llm-env.js';
import { createSiteLocks } from '../sites/site-write.js';

const { withSiteLock: inTurn } = createSiteLocks();

/** Every address of a view, under any name, with any user name and password taken out. @param {any} v */
export function withoutUrlCredentials(v) {
  if (typeof v === 'string') return /^[a-z][a-z0-9+.-]*:\/\/|^\/\//i.test(v) ? shownAddress(v) : v;
  if (Array.isArray(v)) return v.map(withoutUrlCredentials);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withoutUrlCredentials(x)]));
}

export function routes(ctx) {
  const store = ctx.store;

  async function configView(sv) {
    const next = await nextStartEnv({ processEnv: sv.processEnv, settingsFile: sv.settingsFile, settingGet: sv.spendStore.settingGet });
    return llmConfigView({ writable: sv.settingsFile.writable, restartable: ctx.config.PROCESS_SUPERVISED === true, next, running: sv.env });
  }

  return [
    {
      method: 'GET', url: '/api/llm', access: 'auth',
      handler: async () => {
        const sv = servicesOf(ctx);
        return llmStatusView(sv.llm, ctx.config, sv.env);
      },
    },
    {
      method: 'GET', url: '/api/llm/config', access: 'auth',
      handler: async (req) => {
        const view = await configView(servicesOf(ctx));
        // A key's holder never reads a user name or password written into a provider address; the signed-in administrator edits it.
        return req.erCaller?.kind === 'user' ? view : withoutUrlCredentials(view);
      },
    },
    {
      method: 'POST', url: '/api/llm/config', access: 'auth', adminOnly: { key: 'api.error.setting.change-admin-only' },
      // One save at a time: the plan is read from the file, and the record and the file are written, in one turn.
      handler: (req, reply) => inTurn('llm-config', async () => {
        const sv = servicesOf(ctx);
        const refused = () => ({ error: t('api.error.llm.save-refused') });
        if (!sv.settingsFile.writable) return reply.code(409).send(refused());
        const body = bodyObject(req);
        const next = await nextStartEnv({ processEnv: sv.processEnv, settingsFile: sv.settingsFile, settingGet: sv.spendStore.settingGet });
        if (!next) return reply.code(500).send(refused());
        const plan = planSave(body, next);
        if (!plan.ok) return reply.code(400).send({ error: plan.errors[0].message, errors: plan.errors });
        const names = Object.keys(plan.values);
        if (names.length) {
          // All or none: the record of what the file saves over goes first, and a file that cannot be written puts it back.
          const kept = await sv.spendStore.settingGet(OVER_SETTING);
          const over = readOver(kept);
          for (const name of names) over.set(name, await fingerprint(sv.processEnv[name]));
          await store.patchSettings({ [OVER_SETTING]: writeOver(over) });
          let w;
          try { w = await sv.settingsFile.write(plan.values); } catch (err) { await store.patchSettings({ [OVER_SETTING]: kept ?? null }); throw err; }
          if (!w.ok) {
            await store.patchSettings({ [OVER_SETTING]: kept ?? null });
            req.log.warn({ names, code: w.code }, 'env file not written');
            return reply.code(500).send(refused());
          }
        }
        req.log.info({ names, by: req.erCaller.email }, 'ai provider settings saved');
        return configView(sv);
      }),
    },
  ];
}
