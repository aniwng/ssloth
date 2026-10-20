import {createClient} from '@sanity/client'
import dotenv from 'dotenv'
dotenv.config({path: '../.env'})
const c = createClient({projectId: process.env.PUBLIC_SANITY_PROJECT_ID, dataset: process.env.PUBLIC_SANITY_DATASET||'production', apiVersion:'2024-01-01', token: process.env.SANITY_WRITE_TOKEN, useCdn:false})
const q = process.argv[2]
console.log(JSON.stringify(await c.fetch(q), null, 1))
