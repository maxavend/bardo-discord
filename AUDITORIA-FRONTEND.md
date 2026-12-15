# Bardo · Auditoría de interfaz y shadcn

11 de diciembre de 2026

La revisión cubre Inicio, Documentos y su editor, Reuniones, Tareas, Notas de voz, Ajustes y el directorio de Discord. Se aplicaron los criterios de Impeccable y Better Writing sobre el lenguaje visual de Bardo y su glosario.

## UX, interfaz y textos

| Hallazgo | Corrección aplicada |
| --- | --- |
| La cabecera podía perder separación entre pestañas y acciones al estrechar la ventana. | La cabecera conserva el espacio de las acciones y compacta los controles según el ancho útil, incluidos los marcos de escritorio. |
| Limpiar una búsqueda podía quitar el foco. Los buscadores usaban controles distintos para la misma tarea. | Documentos, Reuniones, Notas de voz y el directorio comparten un campo de búsqueda con una acción accesible que devuelve el foco. Los resultados vacíos nombran la consulta. |
| El diálogo de borrador ofrecía descartar mediante el control de cancelación. | «Continuar borrador» recibe el foco inicial. «Descartar y empezar otro» muestra la consecuencia en la propia acción. |
| Los estados vacíos repetían motivos decorativos en Inicio y usaban composiciones dispares entre bibliotecas. | Inicio queda más compacto. Documentos y Reuniones comparten la estructura del estado vacío, con una explicación breve y una acción. |
| Quitar los filtros de Tareas o eliminar la última nota podía dejar a la persona sin un punto de retorno claro. | El foco vuelve al filtro, a la siguiente nota, al buscador o a la biblioteca, según el estado de la vista. |
| Notas de voz preparaba audio aunque el detalle estuviera oculto en la lista móvil. | La lectura del audio se inicia cuando aparece el detalle. La eliminación usa una confirmación y explica la consecuencia para los documentos enlazados. |
| Los mensajes del directorio y de audio mezclaban contexto secundario, estado y recuperación. | El directorio acerca el acceso a Notas de voz al encabezado, muestra los resultados filtrados y ofrece una acción directa cuando faltan servidores. Los errores de audio y ajustes indican el paso siguiente. |

## shadcn y Base UI

El inventario local de la CLI identificó 30 componentes de shadcn en Vite y Tailwind v4, con `base-luma`, iconos Lucide y `rsc: false`.

| Área | Resultado |
| --- | --- |
| Dialog, Alert Dialog, Popover | Se usan los estados de Base UI para animar las superficies. Ajustes conserva su contenido hasta que termina el cierre mediante `onOpenChangeComplete`. |
| Select, Combobox, Tooltip | Se retiraron las clases de animación duplicadas o anuladas. Las superficies usan transiciones de entrada y salida con los estados de Base UI y respetan movimiento reducido. Select conserva la posición alineada al elemento cuando se configura de esa forma. |
| Tabs, Toggle Group | Ajustes usa el indicador de Base UI y sus variables de posición. Toggle Group usa `data-pressed` y consume el arreglo de valores de su API. |
| Button, Switch, Progress, Accordion | Las transiciones apuntan a propiedades concretas. El acordeón usa la altura del panel y añade un indicador de foco visible. |
| Dropdown Menu | El wrapper de Radix conserva el comportamiento de selección del editor y los submenús en línea en móvil. Se ajustó el origen visual de la apertura y se desactiva su animación con movimiento reducido. |
| Composición y tema | Los nuevos controles reutilizan `InputGroup`, `Empty` y botones del sistema. Los perfiles claro y oscuro mantienen sus tokens, tipografía y formas. |

La optimización comprobada se concentra en el ciclo de los componentes, sus propiedades animadas y el trabajo de audio evitado fuera de vista. El build sigue reportando chunks grandes del editor y PDF.

Referencias de implementación. [shadcn/ui para Base UI](https://ui.shadcn.com/docs/components/base/dialog) · [Transiciones de Base UI](https://base-ui.com/react/handbook/animation) · [Better Writing](https://www.skills.sh/jakubkrehel/skills/better-writing)

## Verificación

- Lint, TypeScript y build aprobados. 698 pruebas de Node aprobadas.
- Recorrido de Inicio, biblioteca y editor de Documentos, Reuniones, Tareas y Notas de voz a 320, 390, 768, 1094 y 1280 px. El ancho de la página se mantuvo dentro del viewport.
- La primera corrida de Playwright aprobó 391 pruebas y detectó tres fallos del mismo enlace a Notas de voz. El enlace volvió a su semántica nativa y pasó en escritorio y en los dos anchos móviles. La repetición dirigida terminó con 20 pruebas aprobadas y 3 omisiones por viewport.
- Las 9 comprobaciones finales de foco al limpiar la búsqueda, altura de controles y etiquetas de botones pasaron en 320, 390 y 1280 px.
- Los recorridos aislados comprobaron búsqueda con teclado, Ajustes, importación de WAV, cambio de velocidad y confirmación de eliminación en Chromium y en un perfil persistente de WebKit. Los permisos reales de captura y la sesión en el cliente de Discord quedan fuera de esa verificación.
