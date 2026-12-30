// The narrow store view the meter, prices and admission use, over the one Store.
// No behaviour of its own: names and shapes only.

/** @param {import('./interface.js').Store} store @returns {import('../../../core/src/spend-store.js').SpendStore} */
export function spendStoreOf(store) {
  return {
    usageAdd: (key, period, delta) => store.addUsage(key, period, delta),
    usageGet: (key, period) => store.getUsage(key, period),
    quotaGet: (key) => store.getQuota(key),
    quotaSet: async (key, value) => { await store.setQuota(key, value); },
    settingGet: async (name) => {
      const all = await store.getSettings();
      return Object.prototype.hasOwnProperty.call(all, name) ? all[name] : undefined;
    },
    settingSet: async (name, value) => { await store.patchSettings({ [name]: value }); },
    secretGet: (name) => store.getSecret(name),
    secretGetOrCreate: (name, make) => store.getOrCreateSecret(name, make),
  };
}
