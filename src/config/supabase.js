const { createClient } = require("@supabase/supabase-js");
const env = require("./env");

let publicClient = null;
let adminClient = null;

function getSupabaseClient() {
  if (!env.supabase.url || !env.supabase.publishableKey) return null;
  if (!publicClient) {
    publicClient = createClient(env.supabase.url, env.supabase.publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return publicClient;
}

function getSupabaseAdmin() {
  if (!env.supabase.url || !env.supabase.secretKey) return null;
  if (!adminClient) {
    adminClient = createClient(env.supabase.url, env.supabase.secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return adminClient;
}

let bucketEnsured = false;

async function ensureStorageBucket() {
  const client = getSupabaseAdmin();
  if (!client || !env.supabase.bucket) return false;
  if (bucketEnsured) return true;
  try {
    const { data } = await client.storage.listBuckets();
    if (!(data || []).some((b) => b.name === env.supabase.bucket)) {
      await client.storage.createBucket(env.supabase.bucket, { public: true });
    }
    bucketEnsured = true;
    return true;
  } catch {
    return false;
  }
}

async function checkSupabaseConnection() {
  const client = getSupabaseAdmin() || getSupabaseClient();
  if (!client) return { configured: false, ok: false };
  try {
    const { error } = await client.storage.listBuckets();
    return { configured: true, ok: !error, error: error?.message || null };
  } catch (err) {
    return { configured: true, ok: false, error: err.message };
  }
}

module.exports = {
  getSupabaseClient,
  getSupabaseAdmin,
  ensureStorageBucket,
  checkSupabaseConnection,
};
