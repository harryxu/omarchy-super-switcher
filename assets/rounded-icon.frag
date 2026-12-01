#version 440

// Regenerate with qsb --glsl '100 es,120,150' -o assets/rounded-icon.frag.qsb assets/rounded-icon.frag
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;

layout(std140, binding = 0) uniform Main {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec2 itemSize;
    vec4 imageRect;
    vec2 artworkExtent;
    float cornerRadius;
} uniforms;

layout(binding = 1) uniform sampler2D source;

void main() {
    vec2 position = qt_TexCoord0 * uniforms.itemSize;
    vec2 halfExtent = uniforms.artworkExtent * 0.5;
    vec2 offset = abs(position - uniforms.itemSize * 0.5) - halfExtent + uniforms.cornerRadius;
    float distanceToEdge = length(max(offset, vec2(0.0)))
        + min(max(offset.x, offset.y), 0.0) - uniforms.cornerRadius;
    float feather = max(fwidth(distanceToEdge) * 0.5, 0.001);
    float coverage = 1.0 - smoothstep(-feather, feather, distanceToEdge);
    vec2 imageUv = (position - uniforms.imageRect.xy) / uniforms.imageRect.zw;
    fragColor = texture(source, imageUv) * coverage * uniforms.qt_Opacity;
}
