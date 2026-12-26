import {defineConfig} from 'vite'
import {readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
export default defineConfig({
  base:'./',
  worker:{format:'es'},
  build:{target:'es2022'},
  plugins:[{
    name:'offline',
    closeBundle(){
      const files = readdirSync('dist',{recursive:true}).filter(file => file !== 'assets' && file !== 'sw.js')
      const shell = files.filter(file => !file.endsWith('.bin'))
      const hash = createHash('sha256')
      const template = readFileSync('scripts/sw.js','utf8')
      hash.update(template)
      for (const file of shell) hash.update(readFileSync('dist/'+file))
      writeFileSync('dist/sw.js', template.replace('SHELL_FILES',JSON.stringify(shell))
        .replace('BUILD_ID',hash.digest('hex').slice(0,16)))
    }
  }]
})
