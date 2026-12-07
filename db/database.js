// db/database.js - Cliente de Supabase y operaciones CRUD de avistamientos
// Encapsula el acceso a la tabla `avistamientos` (PostgreSQL en Supabase) y
// expone funciones asíncronas para que el servidor no dependa de callbacks.
//
// Requiere las variables de entorno:
//   SUPABASE_URL  -> URL del proyecto (https://xxxx.supabase.co)
//   SUPABASE_KEY  -> Clave del proyecto. Al usarse solo en el servidor, se
//                    recomienda la clave `service_role` (nunca exponerla al navegador).

const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error(
    'Faltan las variables de entorno SUPABASE_URL y SUPABASE_KEY. ' +
      'Configúrelas en Vercel (Project Settings > Environment Variables) o en un archivo .env local.'
  );
}

// Cliente único compartido por toda la aplicación (base de datos y Storage).
const supabase = createClient(supabaseUrl, supabaseKey);

const TABLA = 'avistamientos';

// Devuelve todos los avistamientos, del más reciente al más antiguo.
async function obtenerAvistamientos() {
  const { data, error } = await supabase
    .from(TABLA)
    .select('*')
    .order('creado_en', { ascending: false });

  if (error) {
    throw new Error(`Supabase (select ${TABLA}): ${error.message}`);
  }

  return data ?? [];
}

// Inserta un avistamiento y devuelve el registro recién creado.
async function guardarAvistamiento(datos) {
  const {
    titulo,
    especie,
    ubicacion,
    fecha,
    descripcion = null,
    imagen_url,
    observador_nombre
  } = datos;

  const observador =
    observador_nombre && String(observador_nombre).trim()
      ? String(observador_nombre).trim()
      : 'Anónimo';

  const { data, error } = await supabase
    .from(TABLA)
    .insert([
      {
        titulo,
        especie,
        ubicacion,
        fecha,
        descripcion,
        imagen_url,
        observador_nombre: observador
      }
    ])
    .select();

  if (error) {
    throw new Error(`Supabase (insert ${TABLA}): ${error.message}`);
  }

  // `.select()` devuelve el registro insertado como primer elemento del arreglo.
  return data[0];
}

// Elimina un avistamiento por id. Devuelve true si existía y fue eliminado.
async function eliminarAvistamiento(id) {
  // `.select()` permite saber cuántas filas fueron borradas (PostgREST no
  // devuelve un contador en los DELETE) y así conservar el 404 de la API.
  const { data, error } = await supabase
    .from(TABLA)
    .delete()
    .eq('id', id)
    .select();

  if (error) {
    throw new Error(`Supabase (delete ${TABLA}): ${error.message}`);
  }

  return Array.isArray(data) && data.length > 0;
}

module.exports = {
  supabase,
  obtenerAvistamientos,
  guardarAvistamiento,
  eliminarAvistamiento
};
