#include <metal_stdlib>
using namespace metal;
struct P{
 float t,x,y,h, yaw,roll,tilt, opacity,change,mode,tapx,tapy,age, type,offset,side, scale,fly, shift, progress;
};
float box(float2 p,float2 b,float r){
 float2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;
}
float2 turn(float2 p,float a){return float2(p.x*cos(a)-p.y*sin(a),p.y*cos(a)+p.x*sin(a));}
float sq(float x){return x*x;}
float3 field(float2 f,float t,float portrait,float side){
 float2 uv=f;
 uv.x=mix(uv.x,1.-uv.x,side);
 float x=uv.x-.5,y=uv.y-.5;
 float k=sin(.48*t),d=.08*sin(.31*t);
 float3 bg=float3(.037,.029,.063);
 float glow=exp(-2.9*sq(x-.21)-4.*sq(y+.06));
 bg+=glow*float3(.153,.077,.282);
 float2 q=turn(float2(x,y),.49+.1*k);
 float a=q.y-.145+.175*sin(q.x*4.1-.38*t)+d;
 float b=q.y-.27+.175*sin(q.x*4.1-.38*t-.82)+d;
 float fade=(.25+.75*smoothstep(-.23,.34,x))*(.75+.25*sin(t*.6));
 float ribbon=exp(-sq(a/(.059+.09*(.5+q.x))))*.31+exp(-abs(a)*5.)*.43;
 bg+=float3(.57,.422,.85)*ribbon*fade;
 bg=mix(bg,float3(.087,.045,.156),smoothstep(-.004,.18,b)*.87);
 bg+=float3(.39,.28,.82)*fade*exp(-abs(b)*15.)*.62;
 bg+=float3(.18,.12,.34)*exp(-sq((q.y+.48+.085*cos(q.x*6.+t*.24))*6.))*smoothstep(-.24,.35,x);
 bg+=float3(.084,.043,.132)*exp(-6.*sq(x+.45)-10.*sq(y-.48));
 return bg;
}
constexpr sampler smp(coord::normalized,filter::linear,address::clamp_to_edge);
kernel void scene(texture2d<float,access::write> out [[texture(0)]],texture2d<float> A [[texture(1)]],texture2d<float> B [[texture(2)]],texture2d<float> plate [[texture(3)]], constant P& p [[buffer(0)]],uint2 at [[thread_position_in_grid]]){
 float2 s=float2(out.get_width(),out.get_height());
 float2 uv=(float2(at)+.5)/s;
 float t=p.t;
 float3 c=field(uv,t,s.x<s.y,p.side);
 c*=1.-.55*smoothstep(22.7,23.8,t)*exp(-3.*sq(uv.x-.5)-6.*sq(uv.y-.50));
 float height=p.h*s.y;
 float2 v=turn((uv-float2(p.x,p.y))*s/height,-p.roll);
 float yaw=p.yaw,pitch=p.tilt;
 float2 w=v/float2(cos(yaw),cos(pitch));
 w/=1.+dot(w,float2(sin(yaw),sin(pitch)))*.43;
 float aa=.82/height;
 float2 dim=float2(201./874.,.5);
 float r=.0695;
 float dist=box(w,dim,r);
 float2 delta=float2(-sin(yaw),sin(pitch))*.039;
 float back=box(w-delta,dim,r);
 float skin=min(back,dist)-.013;
 float3 bg=c;
 c*=1.-.55*exp(-max(0.,box(w-float2(.013,.039),dim,r))*10.);
 float2 norm=normalize(max(abs(w)-dim+r,0.)*sign(w)+.000001);
 float spec=saturate(.44+.42*sin(w.y*16.+w.x*11.+.85*t)+.1*cos(w.y*35.-.61*t));
 float glint=pow(saturate(dot(norm,float2(-.60,-.80))),5.)+pow(saturate(dot(norm,float2(.92,.39))),8.);
 float3 metal=float3(.73,.709,.79)*(.23+spec*.65+glint*.75);
 float button=min(min(box(w-float2(-.244,-.283),float2(.003,.020),.002),box(w-float2(-.244,-.185),float2(.003,.039),.002)),min(box(w-float2(-.244,-.088),float2(.003,.039),.002),box(w-float2(.244,-.124),float2(.003,.063),.002)));
 c=mix(c,metal*.7,1.-smoothstep(-aa,aa,button));
 c=mix(c,metal*(.59+.5*exp(-sq((skin+.0011)/.001))),1.-smoothstep(-aa,aa,skin));
 c=mix(c,metal*(.5+.81*exp(-sq((dist+.012)/.0011))),1.-smoothstep(-aa,aa,dist-.0134));
 c=mix(c,float3(.016,.014,.022)+.075*metal,1.-smoothstep(-aa,aa,dist-.0104));
 if(dist<aa){
  float2 u=w/(2.*dim)+.5;
  float mixx=p.change;
  float2 ua=u,ub=u;
  if(p.mode==1.){
    ua.x+=.21*mixx;ub.x-=1.-mixx;
    mixx=smoothstep(-.001,.001,ub.x);
  }else if(p.mode==2.){
    ub.y-=1.-mixx;
    mixx=smoothstep(-.001,.001,ub.y);
  }else if(p.mode==3.){
    ua.y+=p.shift*p.change;
    ub.y-=p.shift*(1.-p.change);
    mixx=smoothstep(.48,.54,p.change);
    if(u.y<.148||u.y>.89){ua=ub=u;mixx=p.change;}
  }
  if(p.mode==5.){
   ub.x+=.21*(1.-p.change);ua.x-=p.change;
   mixx=1.-smoothstep(-.001,.001,ua.x);
  }else if(p.mode==4.){
    float z=p.change;
    float2 dim2=mix(float2(.079,.036),float2(.5),z);
    float2 center=mix(float2(.847,.252),float2(.5),z);
    ub=(u-center)/(2.*dim2)+.5;
    ua=(ua-.5)*(1.-.24*z)+.5;
    mixx=(1.-smoothstep(-aa,aa,box((u-center)*2.*dim,dim2*2.*dim,.018+.05*z)))*smoothstep(0.,.34,z);
  }
  float3 px=mix(A.sample(smp,ua).rgb,B.sample(smp,ub).rgb,mixx);
  if(p.mode==1.)px*=1.-.32*exp(-abs(ub.x)*9.)*step(ub.x,0.)*sin(p.change*3.14);
  float touch=p.age;
  if(touch>=0.&&touch<.62){
   float z=touch/.62;
   float rad=length((u-float2(p.tapx,p.tapy))*2.*dim);
   float ring=abs(rad-.016-.046*(1.-pow(1.-z,3.)));
   float visibility=smoothstep(0.,.16,z)*(1.-smoothstep(.28,1.,z));
   px=mix(px,float3(.72,.58,1.),visibility*(.31*exp(-rad*32.)+.72*(1.-smoothstep(.0007,.0023,ring))));
   px=mix(px,float3(1.),.88*(1.-smoothstep(.012,.014,rad))*visibility);
  }
  px+=.033*pow(saturate(.22-w.x-.94*w.y+.055*sin(t)),4.);
  float pill=box(w-float2(0.,-.4586),float2(.071,.0213),.0213);
  px=mix(px,float3(.001),1.-smoothstep(-aa,aa,pill));
  float lens=length(w-float2(.048,-.4586));
  px+=float3(.036,.055,.09)*exp(-sq(lens/.005))+float3(.043,.042,.08)*exp(-sq((lens-.0075)/.001));
  c=mix(c,px,1.-smoothstep(-aa,aa,dist));
 }
 c=mix(bg,c,p.opacity);
 float2 st=uv;st.y-=p.offset/s.y;
 float4 ink=plate.sample(smp,st);
 c=c*(1.-ink.a*p.type)+ink.rgb*p.type;
 float grain=fract(52.982*fract(dot(float2(at),float2(.06711,.005838))))-.5;
 c+=grain*.012;
 out.write(float4(c,1.),at);
}
