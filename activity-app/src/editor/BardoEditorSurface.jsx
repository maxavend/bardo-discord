import { forwardRef } from 'react';
import { PlateContent } from 'platejs/react';

export const BardoEditorSurface = forwardRef(function BardoEditorSurface({ onFocus, onBlur, ...props }, ref) {
  return (
    <PlateContent
      ref={ref}
      className="doc-body editable-body outline-none"
      role="textbox"
      aria-label="Contenido del documento"
      aria-multiline="true"
      placeholder="Escribe o usa / para insertar un bloque…"
      onFocus={onFocus}
      onBlur={onBlur}
      {...props}
    />
  );
});
