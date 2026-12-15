export function withLocalTextNormalization(editor) {
  // Slate vuelve a comprobar todos los bloques de la raíz por cada carácter.
  // Editar texto dentro de un bloque no cambia sus hermanos. Conservamos la
  // hoja y todos sus contenedores, y las rutas completas para cambios de estructura.
  const dirtyPaths = editor.getDirtyPaths;
  editor.getDirtyPaths = op => {
    const paths = dirtyPaths(op);
    if ((op.type === 'insert_text' || op.type === 'remove_text') && op.path.length > 1) {
      return paths.filter(path => path.length > 0);
    }
    return paths;
  };
  return editor;
}
