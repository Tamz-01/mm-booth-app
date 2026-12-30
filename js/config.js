// Address of the online database. Both values are meant to be public:
// the database itself checks every sign-in. Never put a "secret" or
// "service_role" key, a PIN or a password in this file.
const local = ['localhost', '127.0.0.1'].includes(location.hostname);

export const DB_URL = local ? location.origin : 'https://wfyamefoeptsbbxslvod.supabase.co';
export const DB_KEY = local ? 'local-test' : 'sb_publishable_y2ztDLcanxFIT-5gZIxuyA_kIkodxpp';
