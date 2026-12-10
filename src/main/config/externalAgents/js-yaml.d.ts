/**
 * 最小类型声明：js-yaml 未随包提供类型，项目仅在此模块用 `load` 解析 YAML 文本。
 * 返回 unknown，调用方必须自行收窄（不引入 any 逃逸口）。
 */
declare module "js-yaml" {
	export function load(input: string, options?: Record<string, unknown>): unknown;
}
