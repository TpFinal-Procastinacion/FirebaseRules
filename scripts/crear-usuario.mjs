// Uso: node scripts/crear-usuario.mjs <ruta-service-account.json> <datos.json>
// datos.json: objeto o array con email (obligatorio), password y uid opcionales, y campos de users/{uid}.
// Los campos se validan contra el usuario plantilla; createdAt/lastSync siempre = ahora.
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const PLANTILLA_UID = 'DgwlTuEikGWcIcD1LeeJf1VE3o23';
const CAMPOS_FECHA_HOY = ['createdAt', 'lastSync'];
const CAMPOS_SOLO_AUTH = ['password', 'uid'];

const [rutaClave, rutaDatos] = process.argv.slice(2);
if (!rutaClave || !rutaDatos) {
  console.error('Uso: node scripts/crear-usuario.mjs <ruta-service-account.json> <datos.json>');
  process.exit(1);
}
const entrada = JSON.parse(readFileSync(rutaDatos, 'utf8'));
const usuarios = Array.isArray(entrada) ? entrada : [entrada];

initializeApp({ credential: cert(JSON.parse(readFileSync(rutaClave, 'utf8'))) });
const auth = getAuth();
const db = getFirestore();

const plantillaSnap = await db.doc(`users/${PLANTILLA_UID}`).get();
if (!plantillaSnap.exists) {
  console.error(`No existe users/${PLANTILLA_UID} en Firestore.`);
  process.exit(1);
}
const plantilla = plantillaSnap.data();

function ahoraComo(valor) {
  if (valor instanceof Timestamp) return Timestamp.now();
  if (typeof valor === 'number') return Date.now();
  return new Date().toISOString();
}

function tipoDe(valor) {
  if (valor instanceof Timestamp) return 'fecha';
  if (Array.isArray(valor)) return 'array';
  if (valor === null) return 'null';
  return typeof valor;
}

function vacioComo(modelo) {
  return { number: 0, string: '', boolean: false, array: [] }[tipoDe(modelo)] ?? null;
}

function convertir(clave, valor, modelo) {
  const tipo = tipoDe(modelo);
  if (tipo === 'fecha') {
    const fecha = new Date(valor);
    if (Number.isNaN(fecha.getTime())) throw new Error(`${clave}: fecha invalida "${valor}"`);
    return Timestamp.fromDate(fecha);
  }
  if (tipo !== 'null' && tipo !== tipoDe(valor)) {
    throw new Error(`${clave}: se esperaba ${tipo} y llego ${tipoDe(valor)}`);
  }
  return valor;
}

// Se valida todo antes de crear nada, para no dejar altas a medias.
const preparados = usuarios.map((u) => {
  if (!u.email) throw new Error(`Falta email en ${JSON.stringify(u)}`);
  const desconocidos = Object.keys(u).filter((k) => !(k in plantilla) && !CAMPOS_SOLO_AUTH.includes(k));
  if (desconocidos.length) {
    throw new Error(`${u.email}: campos que no existen en users: ${desconocidos.join(', ')}`);
  }
  const datos = {};
  for (const [clave, modelo] of Object.entries(plantilla)) {
    if (CAMPOS_FECHA_HOY.includes(clave)) datos[clave] = ahoraComo(modelo);
    else if (clave in u) datos[clave] = convertir(clave, u[clave], modelo);
    else datos[clave] = vacioComo(modelo);
  }
  if ('displayName' in datos && !datos.displayName) datos.displayName = u.email.split('@')[0];
  return { u, datos };
});

for (const { u, datos } of preparados) {
  const password = u.password ?? randomBytes(9).toString('base64url');
  const { uid } = await auth.createUser({
    ...(u.uid && { uid: u.uid }),
    email: u.email,
    password,
    displayName: datos.displayName || undefined,
  });
  try {
    await db.doc(`users/${uid}`).set(datos);
  } catch (e) {
    await auth.deleteUser(uid);
    throw e;
  }
  console.log(`uid: ${uid}\nemail: ${u.email}\npassword: ${password}\n`, datos, '\n');
}
