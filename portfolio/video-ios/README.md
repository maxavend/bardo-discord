# Bardo para iPhone

Video de presentación de 26 segundos para el portafolio. Las dos versiones tienen encuadres propios, música instrumental original e indicadores de toque. Cada MP4 tiene una portada JPG del mismo nombre.

- **Bardo-iOS.mp4** · Horizontal, 1920 × 1080.
- **Bardo-iOS-vertical.mp4** · Vertical, 1080 × 1920.

## Origen de las imágenes

La apertura usa capturas de la pantalla de inicio del iPhone 17 Pro simulado con iOS 27 y de Bardo Demo en la selección de servidores, con y sin bienvenida. Se unificó la barra de estado. Las pantallas interiores de Estudio Norte, el canal de producto, la agenda y la tarea son recreaciones gráficas basadas en el código SwiftUI y los datos de ejemplo. Los gestos y las transiciones se animaron durante el montaje. Es una pieza de presentación, no una grabación continua del producto.

## Volver a exportar

En macOS con Metal, las herramientas de Xcode y FFmpeg con libx264, ejecutar `bash fuentes/generar.sh` desde esta carpeta. El script reemplaza las dos versiones y sus portadas. Los archivos intermedios se generan en una carpeta temporal.
