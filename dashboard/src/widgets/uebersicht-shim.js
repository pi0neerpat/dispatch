import React from 'react'
import { css as emotionCss } from '@emotion/css'
import { api } from '../lib/api.js'

export const css = emotionCss
export { React }
export async function runWidgetCommand(command) {
  try { return await api('/widgets/run', { method: 'POST', body: { command } }) }
  catch (error) { return { output: '', error: error.message } }
}

export async function run(command, callback) {
  const { output, error } = await runWidgetCommand(command)
  callback?.(error, output)
  if (error !== null) throw new Error(error)
  return output
}

let taskHandler = null
export function setOpenTaskHandler(handler) { taskHandler = handler }
export function openTask(key) { if (key) taskHandler?.(key) }

globalThis.dispatchWidgetShim = { React, css, run, openTask }
