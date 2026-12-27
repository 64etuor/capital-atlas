import { defineConfig } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // React Compiler (babel-plugin-react-compiler) via rolldown babel bridge
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
  // Let Vite split the engines at the MapCanvas and StationView imports.
  // A manual deck group can pull React into the WebGL bundle on every route.
})
