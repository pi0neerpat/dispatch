import React from 'react'
import { css as emotionCss } from '@emotion/css'
import { api } from '../lib/api.js'

export const css = emotionCss
export { React }
export async function run(command, callback) {
  let result
  try { result = await api('/widgets/run', { method: 'POST', body: { command } }) }
  catch (error) { result = { output: '', error: error.message } }
  callback?.(result.error, result.output)
  return result
}

globalThis.dispatchWidgetShim = { React, css, run }
