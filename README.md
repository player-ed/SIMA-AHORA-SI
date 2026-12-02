# Nombre del proyecto:
SIMA - Sistema Integral de Mantenimiento Automotriz
 
# Equipo :
-Aviles Cruz Oswaldo Said
-Chi Rodríguez Karla Jhoana
-Chim Balam Edgar Joaquin
-Rocha Vajello Jessica
 
# Problema:
El problema principal es que el taller automotriz no maneja un registro formal de los vehículos que entran.Actualmente, todo lo anotan en libretas. Esta situacion afecta a todos ya que causa errores de organizacion, perdida de informacion y mucha confucion al momento de saber que reparacion o servicio se le hizo a cada automovil
 
# Flujo Seleccionado:
1.- El cliente consulta el catálogo desde el móvil.
2.- El cliente solicita una cita y envía datos de su vehiculo.
3.- La API valida la solicitud y guarda.
4.- El encargado en el taller ve la cita en la aplicación web y la confirma, el cliente ve la confirmación en su móvil.
5.- El vehículo llega al taller y el encargado crea la orden de trabajo.
6.- Se registra el diagnóstico y la cotización.
7.- El cliente revisa la cotización en el móvil y la autoriza.
8.- El taller actualiza el estado de reparación y el cliente puede verlo en su móvil.
9.- Al entregar el vehiculo la orden se cierra y se guarda en el historial.

# Tecnologías utilizadas:
- **Aplicación Móvil:** Flutter + Dart (`dio`, flutter_secure_storage`, `image_picker`, `intl`)
- **Frontend Web:** React + TypeScript + Vite
- **Backend / API REST:** Node.js + Express + TypeScript + Zod
- **Base de Datos:** Microsoft SQL Server
- **Infraestructura y Despliegue:** Docker y Docker Compose
- **Control de versiones:** Git y GitHub

# Instalación y ejecución del proyecto:
## Requisitos previos
- **Docker Desktop** instalado y en ejecución.
- **Flutter SDK** (3.x o superior) y Google Chrome (o emulador Android) para ejecutar la aplicación móvil.

## 1. Levantar Base de Datos, API y Panel Web (Docker)
Desde la carpeta raíz `SIMA/`, ejecutar en la terminal:

docker compose up -d --build

Una vez iniciados los contenedores, los servicios quedan disponibles en:

- API Backend: http://localhost:3000/health

- Panel Web del Taller: http://localhost:5173

- Base de Datos SQL Server: puerto 1433

## 2. Ejecutar la Aplicación Móvil (Flutter)
En una nueva terminal, entrar a la carpeta mobile/ y ejecutar:

cd mobile
flutter pub get
flutter run -d chrome
3. Credenciales de Prueba
Cliente (App Móvil): cliente@sima.mx / sima1234

Encargado de Taller (Panel Web): taller@sima.mx / sima1234
 
# Mapa de navegacion:
![alt text](</docs/Mapa de sitio.jpeg>)
 
# Bocetos:
![alt teweb/xt](/docs/mock/Catalogo.jpeg)
![alt text](</docs/mock/Citas Solicitadas.jpeg>)
![alt text](/docs/mock/Dashboard.jpeg)
![alt text](</docs/mock/Descrpcion de la orden.jpeg>)
![alt text](</docs/mock/Inicio de sesion.jpeg>)
![alt text](</docs/mock/Ordenes de trabajo.jpeg>)
 
#Capturas del proyecto:
 
# Tecnologías utilizadas:
- Frontend: React + TypeScript
- Herramienta de construcción: Vite
- Linter: Oxlint
- Control de versiones: Git y GitHub
 
# Estructura del proyecto:
SIMA/
├── movile/
│   ├── andorid/
│   ├── ios/
│   ├── lib/
│ 
├── backend/
│ 
├── web/
    ├── public/  
    ├──docs/            
    ├── src/
    │   ├── assets/        
    │   ├── components/     
    │   ├── data/           
    │   ├── models/         
    │   ├── pages/         
    │   ├── services/       
    │   ├── util/      
    │   ├── App.tsx   
    │   ├── index.tsx    
    │   └── styles.css      
    ├── package.json         
    ├── tsconfig.json        
    └── vite.config.ts  