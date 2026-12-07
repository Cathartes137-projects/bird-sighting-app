// server.js - Servidor Express y API REST para la aplicación de avistamiento de aves
// Expone los endpoints para listar, crear y eliminar avistamientos. Las fotos se
// reciben en memoria (Multer), se suben a Supabase Storage y los datos se guardan
// en PostgreSQL (Supabase). Exporta la app para Vercel Serverless y, al ejecutarse
// con `npm start`, levanta un servidor local.

const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const {
  supabase,
  obtenerAvistamientos,
  guardarAvistamiento,
  eliminarAvistamiento
} = require('./db/database');

const app = express();
const PORT = process.env.PORT || 3000;

const publicDir = path.join(__dirname, 'public');

// Bucket público de Supabase Storage donde se guardan las fotografías.
const BUCKET_FOTOS = 'avistamientos-fotos';

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Archivos estáticos
app.use(express.static(publicDir));

// Configuración de Multer para las imágenes subidas: se usa memoria en lugar de
// disco porque Vercel Serverless ofrece un sistema de archivos de solo lectura.
const storage = multer.memoryStorage();

// Vercel Serverless limita el cuerpo de la petición a 4.5 MB; se deja margen
// para el resto de campos del formulario multipart.
const LIMITE_IMAGEN_MB = 4;

const TIPOS_IMAGEN_PERMITIDOS = ['image/jpeg', 'image/png', 'image/webp'];

const upload = multer({
  storage,
  limits: { fileSize: LIMITE_IMAGEN_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (TIPOS_IMAGEN_PERMITIDOS.includes(file.mimetype)) {
      cb(null, true);
      return;
    }

    const error = new Error(
      'Formato de imagen no permitido. Solo se aceptan JPEG, PNG o WEBP.'
    );
    error.status = 400;
    cb(error);
  }
});

// Genera un nombre único para el objeto de Storage (evita colisiones entre
// instancias serverless concurrentes) conservando la extensión original.
function generarNombreArchivo(file) {
  return `${Date.now()}-${crypto.randomUUID()}${path.extname(file.originalname)}`;
}

// Elimina la foto de Storage cuando el registro no pudo guardarse en la base de
// datos, para no dejar archivos huérfanos. Es una limpieza de mejor esfuerzo.
async function eliminarFotoStorage(nombreArchivo) {
  if (!nombreArchivo) return;

  const { error } = await supabase.storage
    .from(BUCKET_FOTOS)
    .remove([nombreArchivo]);

  if (error) {
    console.error('Error al eliminar la foto de Storage:', error.message);
  }
}

// GET /api/avistamientos - Lista todos los avistamientos (más reciente primero)
app.get('/api/avistamientos', async (req, res) => {
  try {
    const avistamientos = await obtenerAvistamientos();
    res.json(avistamientos);
  } catch (error) {
    console.error('Error al obtener avistamientos:', error.message);
    res.status(500).json({ error: 'Error al obtener los avistamientos' });
  }
});

// POST /api/avistamientos - Crea un avistamiento con su imagen
app.post('/api/avistamientos', upload.single('imagen'), async (req, res) => {
  const { titulo, especie, ubicacion, fecha, descripcion, observador_nombre } =
    req.body;

  if (!req.file) {
    return res
      .status(400)
      .json({ error: 'La imagen del avistamiento es obligatoria' });
  }

  const camposFaltantes = [];
  if (!titulo || !String(titulo).trim()) camposFaltantes.push('titulo');
  if (!especie || !String(especie).trim()) camposFaltantes.push('especie');
  if (!ubicacion || !String(ubicacion).trim()) camposFaltantes.push('ubicacion');
  if (!fecha || !String(fecha).trim()) camposFaltantes.push('fecha');

  // Se valida antes de subir la imagen para no almacenar fotos de peticiones inválidas.
  if (camposFaltantes.length > 0) {
    return res.status(400).json({
      error: `Faltan campos obligatorios: ${camposFaltantes.join(', ')}`
    });
  }

  const nombreArchivo = generarNombreArchivo(req.file);

  try {
    // 1. Subir el buffer de la imagen a Supabase Storage
    const { error: errorStorage } = await supabase.storage
      .from(BUCKET_FOTOS)
      .upload(nombreArchivo, req.file.buffer, {
        contentType: req.file.mimetype
      });

    if (errorStorage) {
      throw new Error(`Supabase Storage (upload): ${errorStorage.message}`);
    }

    // 2. Obtener la URL pública de la foto subida
    const { data: datosUrl } = supabase.storage
      .from(BUCKET_FOTOS)
      .getPublicUrl(nombreArchivo);
    const publicUrl = datosUrl.publicUrl;

    // 3. Guardar el registro en PostgreSQL con la URL pública de la foto
    const avistamiento = await guardarAvistamiento({
      titulo: String(titulo).trim(),
      especie: String(especie).trim(),
      ubicacion: String(ubicacion).trim(),
      fecha: String(fecha).trim(),
      descripcion: descripcion ? String(descripcion).trim() : null,
      imagen_url: publicUrl,
      observador_nombre
    });

    res.status(201).json(avistamiento);
  } catch (error) {
    console.error('Error al guardar avistamiento:', error.message);
    await eliminarFotoStorage(nombreArchivo);
    res.status(500).json({ error: 'Error al guardar el avistamiento' });
  }
});

// DELETE /api/avistamientos/:id - Elimina un avistamiento por su id
app.delete('/api/avistamientos/:id', async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'El id debe ser un número entero válido' });
  }

  try {
    const eliminado = await eliminarAvistamiento(id);

    if (!eliminado) {
      return res.status(404).json({ error: 'Avistamiento no encontrado' });
    }

    res.json({ mensaje: 'Avistamiento eliminado correctamente' });
  } catch (error) {
    console.error('Error al eliminar avistamiento:', error.message);
    res.status(500).json({ error: 'Error al eliminar el avistamiento' });
  }
});

// Manejo centralizado de errores (incluye los de Multer)
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const mensaje =
      err.code === 'LIMIT_FILE_SIZE'
        ? `La imagen no puede superar los ${LIMITE_IMAGEN_MB} MB.`
        : err.message;
    return res.status(400).json({ error: mensaje });
  }

  if (err) {
    console.error('Error en la petición:', err.message);
    return res
      .status(err.status || 500)
      .json({ error: err.message || 'Error interno del servidor' });
  }

  next();
});

// Inicio del servidor local. En Vercel Serverless solo se exporta la app
// (el archivo se importa como módulo, por lo que `require.main` no es este archivo).
module.exports = app;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Servidor corriendo en http://localhost:${PORT}`);
  });
}
