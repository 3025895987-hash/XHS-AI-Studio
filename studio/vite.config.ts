import {defineConfig} from "vite"
import react from "@vitejs/plugin-react"
export default defineConfig({
  plugins:[react()],
  server:{
    host:'127.0.0.1',
    port:4418,
    proxy:{'/api':'http://127.0.0.1:4417','/media':'http://127.0.0.1:4417'},
    fs:{deny:['.env','.env.*','**/.env*','**/.git/**','**/data/**','**/tmp/**']}
  }
})
