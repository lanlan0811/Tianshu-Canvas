/**
 * 自绘网格层（替代 React Flow 的 <Background>，与 Trae SOLO 的做法一致）。
 * 读取当前视口变换，用 CSS 背景平铺出点阵；缩得太小时把网格步长翻倍，
 * 保持屏幕上的点距不小于 16px，避免低缩放下变成噪声或被完全藏掉。
 */
import { useViewport } from '@xyflow/react'
import { GRID_STEP } from './canvasConfig'

export function GridLayer() {
  const { x, y, zoom } = useViewport()
  let step = GRID_STEP * zoom
  while (step > 0 && step < 16) step *= 2
  return (
    <div
      className="grid-layer"
      style={{
        backgroundSize: `${step}px ${step}px`,
        backgroundPosition: `${x}px ${y}px`,
      }}
    />
  )
}
