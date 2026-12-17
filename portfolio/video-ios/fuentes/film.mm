#import <Cocoa/Cocoa.h>
#import <Metal/Metal.h>
#include <vector>
#include <cmath>
using namespace std;
id<MTLDevice> gpu;
int W,H;
typedef id<MTLTexture> Tex;
Tex texture(int w,int h,void *bytes){
 auto d=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm width:w height:h mipmapped:NO];
 d.usage=bytes?MTLTextureUsageShaderRead:MTLTextureUsageShaderWrite;d.storageMode=MTLStorageModeShared;
 Tex t=[gpu newTextureWithDescriptor:d];
 if(bytes) [t replaceRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:0 withBytes:bytes bytesPerRow:w*4];
 return t;
}
Tex draw(int w,int h,void (^block)(void)){
 @autoreleasepool {
 vector<unsigned char> pixels(w*h*4,0);
 auto cs=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
 auto c=CGBitmapContextCreate(pixels.data(),w,h,8,w*4,cs,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big);
 [NSGraphicsContext saveGraphicsState];
 NSGraphicsContext.currentContext=[NSGraphicsContext graphicsContextWithCGContext:c flipped:NO]; CGContextSetInterpolationQuality(c,kCGInterpolationHigh);
 block(); [NSGraphicsContext restoreGraphicsState];
 CGContextRelease(c);CGColorSpaceRelease(cs);
 return texture(w,h,pixels.data());
 }
}
Tex shot(NSString *name){
 NSImage *im=[[NSImage alloc]initWithContentsOfFile:[name stringByAppendingString:@".png"]]; if(!im){NSLog(@"missing %@",name);exit(1);}
 return draw(804,1748,^{
  [im drawInRect:NSMakeRect(0,0,804,1748)];
  if([name isEqualToString:@"main"]){
   NSImage *bar=[[NSImage alloc]initWithContentsOfFile:@"check.png"];
   CGContextRef c=NSGraphicsContext.currentContext.CGContext;
   CGContextClipToRect(c,CGRectMake(0,1748-106,804,106));
   [bar drawInRect:NSMakeRect(0,0,804,1748)];
  }
 });
}
void line(NSString* value,float x,float y,float size,float wt, NSColor *color,bool center,float ker=-.045){
 auto font=[NSFont systemFontOfSize:size weight:wt];
 NSDictionary *style=@{NSFontAttributeName:font,NSForegroundColorAttributeName:color,NSKernAttributeName:@(size*ker)};
 NSSize dim=[value sizeWithAttributes:style];
 [value drawAtPoint:NSMakePoint(round(x-(center?dim.width*.5:0)),round(H-y-dim.height*.5)) withAttributes:style];
}
void mark(float x,float y,float w,bool center){
 auto im=[[NSImage alloc]initWithContentsOfFile:@"logotype.png"];
 [im drawInRect:NSMakeRect(x-(center?w*.5:0),H-y-w*.1345,w,w*.269)];
}
NSColor* rgb(int h){return [NSColor colorWithSRGBRed:(h>>16)/255. green:(h>>8&255)/255. blue:(h&255)/255. alpha:1];}
void card(float x,float y,float w,float h,float r,int col){
 [rgb(col) setFill];[[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(2*x,H-(y+h)*2,2*w,2*h) xRadius:2*r yRadius:2*r] fill];
}
void txt(NSString *s,float x,float y,float size,int c=0xf8f8fc,float wt=0,bool center=false){
 line(s,2*x,2*y,size*2,wt,rgb(c),center,-.021);
}
void icon(NSString *str,float x,float y,float size,int color=0x258fff){
 auto im=[NSImage imageWithSystemSymbolName:str accessibilityDescription:nil];
 NSRect r=NSMakeRect(x*2-size,H-y*2-size,2*size,2*size);
 auto im2=[im imageWithSymbolConfiguration:[NSImageSymbolConfiguration configurationWithPaletteColors:@[rgb(color)]]];
 [im2 drawInRect:r fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:NO hints:nil];
}
Tex prototype(int j){
 int old=H;H=1748;
 Tex result=draw(804,1748,^{
  NSImage *im=[[NSImage alloc]initWithContentsOfFile:@"check.png"];
  [im drawInRect:NSMakeRect(0,0,804,1748)];
  card(0,58,402,816,0,0);
  int gray=0xa1a1a8,muted=0x8c8c94,white=0xf9f9fa,blue=0x269aff,red=0xff6666;
  auto tile=[](float y,float h){card(16,y,370,h,25,0x1c1c1e);};
  auto rule=[](float y){card(37,y,333,.5,0,0x434346);};
  auto head=[&](NSString *s,float y){txt(s,32,y,17,gray,.27);};
  auto arrow=[](float y){icon(@"chevron.right",357,y,15,0x747478);};
  card(16,62,44,44,22,0x242426);icon(@"chevron.left",38,84,23,white);
  card(342,62,44,44,22,0x242426);icon(j==1?@"plus":@"ellipsis",364,84,22,white);
  txt((@[@"Estudio Norte",@"#producto",@"Reuniones",@"Tus tareas",@"Enviar propuesta"])[j],19,141,33,white,.41);
  if(j==0){
   head(@"Con contenido   4",191);
   tile(214,316);
   for(int i=0;i<4;++i){
    int y=253+i*79;
    icon(i==3?@"speaker.wave.2":@"number",48,y,22,gray);
    txt((@[@"producto",@"diseño",@"general",@"daily"])[i],76,y-12,17,white,.23);
    txt((@[@"5 documentos · 4 reuniones",@"3 documentos · 3 reuniones",@"1 documento",@"5 reuniones"])[i],76,y+12,14,gray);
    arrow(y);if(i<3)rule(y+39);
   }
   head(@"Canales sin contenido   1",575);tile(599,67);icon(@"number",48,632,22,gray);txt(@"anuncios",76,632,17);arrow(632);
   card(28,797,346,52,26,0x242426);icon(@"magnifyingglass",55,823,21,gray);txt(@"Buscar canal",76,823,17,gray);
  }
  if(j==1){
   txt(@"Estudio Norte",21,176,16,gray);
   head(@"Reuniones",228);tile(250,118);icon(@"calendar",52,290,26,blue);
   txt(@"Próxima reunión · En 15 min",80,278,14,gray);
   txt(@"Revisión semanal de producto",80,305,16.5,white,.28);txt(@"45 min · Camila Rojas",80,332,14,gray);arrow(306);
   head(@"Tus tareas",411);tile(434,133);
   for(int i=0;i<2;++i){
    int y=467+i*66;icon(@"circle",48,y,21,i?blue:red);txt(i?@"Preparar la demo del viernes":@"Enviar propuesta a Andes Retail",73,y-10,16,white,.18);
    txt(i?@"Viernes":@"Para hoy",73,y+12,14,i?gray:red);arrow(y);if(!i)rule(y+33);
   }
   head(@"Documentos recientes",612);tile(634,130);
   for(int i=0;i<2;++i){int y=667+64*i;icon(@"doc.text",48,y,21,blue);
    txt(i?@"Acta: Retro del sprint 14":@"Roadmap del primer semestre 2027",70,y,15.5,white,.17);arrow(y);if(!i)rule(y+31);}
  }
  if(j==2){
   tile(195,135);
   txt(@"Revisión semanal",35,232,25,white,.37);txt(@"de producto",35,259,25,white,.37);
   icon(@"clock",45,299,17,gray);txt(@"45 min · Camila Rojas",63,299,16,gray);
   head(@"Agenda",375);tile(399,283);
   for(int i=0;i<4;i++){
    int y=434+70*i;
    txt((@[@"Check-in y métricas de la semana",@"Propuesta a Andes Retail",@"Demo del viernes",@"Cierre y acuerdos"])[i],34,y-10,15.4,white,.23);
    txt((@[@"Camila Rojas",@"Tomás Herrera",@"Diego Muñoz",@"Camila Rojas"])[i],34,y+12,14,gray);
    txt((@[@"10 min",@"15 min",@"15 min",@"5 min"])[i],330,y,14,gray,0,true);if(i<3)rule(y+35);
   }
   card(18,707,366,54,27,0x007aff);txt(@"Iniciar reunión",201,734,17,white,.27,true);
  }
  if(j>=3){
   card(10,118,392,68,0,0);
   txt(@"Enviar propuesta",19,149,32,white,.41);txt(@"a Andes Retail",19,186,32,white,.41);
   tile(237,172);
   for(int i=0;i<3;i++){
    int y=266+57*i;
    icon((@[@"person",@"flag",@"calendar"])[i],48,y,20,gray);
    txt((@[@"Responsable",@"Prioridad",@"Vencimiento"])[i],73,y,16);
    txt((@[@"Camila Rojas",@"Alta",@"Hoy"])[i],310,y,15,i==2?red:gray,0,true);if(i<2)rule(y+28);
   }
   head(j==3?@"Subtareas   2 de 3":@"Subtareas   3 de 3",460);tile(483,190);
   for(int i=0;i<3;i++){
    int y=515+63*i;bool done=i<2||j==4;
    icon(done?@"checkmark.circle.fill":@"circle",50,y,25,done?blue:gray);
    if(done)icon(@"checkmark",50,y,15,white);
    txt((@[@"Validar el alcance con Tomás",@"Revisar el precio con finanzas",@"Adjuntar casos de uso de retail"])[i],75,y,16,done?gray:white);
    if(i<2)rule(y+31);
   }
  }
  if(j){
   card(12,784,378,72,36,0x222224);
   int a=j==1?0:j==2?2:3;
   for(int i=0;i<5;++i){
    int x=54+73*i,c=a==i?blue:white;if(a==i)card(x-35,790,70,60,30,0x373739);
    icon((@[@"house.fill",@"doc.text.fill",@"calendar",@"checklist",@"waveform"])[i],x,810,23,c);
    txt((@[@"Inicio",@"Docs",@"Reuniones",@"Tareas",@"Voz"])[i],x,835,10,c,.23,true);
   }
  }
 });H=old;return result;
}
struct P{
 float t,x,y,h, yaw,roll,tilt, opacity,change,mode,tapx,tapy,age, type,offset,side, scale,fly,shift,progress;
};
float sat(float x){return max(0.f,min(1.f,x));}
float smooth(float x){x=sat(x);return x*x*(3-2*x);}
float go(float t,float a,float b){return smooth((t-a)/(b-a));}
float ease(float x){return 1-pow(1-sat(x),4);}
Tex title(int j){
 bool v=W<H;
 return draw(W,H,^{
  NSArray *a=@[@"Tu equipo,",@"Todo el canal,",@"Cada reunión,",@"Del acuerdo",@"Bardo"];
  NSArray *b=@[@"en tu bolsillo.",@"de un vistazo.",@"con su agenda.",@"a la tarea.",@""];
  NSColor *white=rgb(0xfaf9ff),*purple=rgb(0xc8a5ff);
  bool right=j==1||j==3;
  if(j==4){
   mark(W*.5,H*.455,v?550:490,true);
   line(@"bardo.maxavend.com",W*.5,H*.455+152,43,.12,white,true,-.023);
  }else if(v){
   float fs=j==0?95:88;
   line(a[j],540,153,fs,.36,white,true);
   line(b[j],540,153+fs*1.04,fs,.36,purple,true);
  }else{
   float x=right?948:186;float sz=j==0?120:(j==3?112:102);
   mark(x+5,363,163,false);
   line(a[j],x,503,sz,.36,white,false);
   line(b[j],x,503+sz*1.02,sz,.36,purple,false);
  }
 });
}
int main(int argc,char** argv){
 @autoreleasepool{
  bool v=atoi(argv[1]); W=v?1080:1920;H=v?1920:1080;
  gpu=MTLCreateSystemDefaultDevice();if(!gpu){NSLog(@"No GPU");return 2;}
  NSError *err=nil;
  NSString *source=[NSString stringWithContentsOfFile:@"gpu.metal" encoding:NSUTF8StringEncoding error:&err];
  id<MTLLibrary> lib=[gpu newLibraryWithSource:source options:nil error:&err];if(!lib){NSLog(@"%@",err);return 3;}
  auto kernel=[gpu newComputePipelineStateWithFunction:[lib newFunctionWithName:@"scene"] error:&err];if(!kernel){NSLog(@"%@",err);return 3;}
  auto queue=[gpu newCommandQueue]; Tex out=texture(W,H,NULL);
  vector<unsigned char> pix(W*H*4);
  Tex plate=nil,sc[10]={nil};int last=-1;
  NSArray *names=@[@"first",@"main",@"check",@"0",@"1",@"2",@"1",@"3",@"4"];
  float starts[]={0,4.5,10.,16.,23.,26.};
  float taps[]={1.5,3.5,6,8,11,14.5,17.5,20.5};
  float places[][2]={{.847,.252},{.852,.241},{.355,.361},{.368,.292},{.49,.346},{.094,.096},{.448,.535},{.123,.732}};
  for(int f=argc>2?atoi(argv[2]):0;f<(argc>3?atoi(argv[3]):780);f+=argc>4?atoi(argv[4]):1)@autoreleasepool{
   float t=f/30.f;int j=0;while(t>=starts[j+1])++j;
   float age=t-starts[j],left=starts[j+1]-t;
   if(last!=j){plate=title(j);last=j;}
   P p={};p.t=t;p.side=go(t,4.05,4.95)-go(t,9.56,10.44)+go(t,15.56,16.44)-go(t,22.5,24);
   p.type=ease((age-.22)/.67f)*go(left,.24,.58);p.offset=36*(1-ease(age/.78)) - 22*(1-go(left,0,.37));
   if(j==4){p.type=go(age,.08,.56);p.offset=22*(1-ease(age/.75));}
   float intro=1-ease(t/1.42f),exit=go(t,22.24,23.28);
   float detail=go(t,.50,1.45)-go(t,3.73,4.5)+go(t,4.85,5.95)-go(t,8.13,9.17)+go(t,10.15,11.0)-go(t,11.9,13.55)+go(t,18.6,20.35)-go(t,21.36,22.40);
   float sign=1-2*p.side;
   p.x=v?.5:.728-.465*p.side;
   p.y=(v?.585:.5)+.21*intro+.82*exit+.005*sin(2*t);
   p.h=(v?.754:.879)+.04*sin(.57*t)*.32+(v?.154:.482)*detail-.15*intro;
   p.y+=(v?.095:(t<15?.215:-.068))*detail;
   p.yaw=sign*(.155+.11*cos(1.25*t))+.48*intro;
   p.roll=sign*(.035+.029*sin(1.06*t))+.17*intro;
   p.tilt=.049*cos(1.76*t);
   p.opacity=1-exit;
   int a=0;while(a<8&&t>=taps[a]+.52)a++;
   int b=min(8,a+1);p.age=-1;
   if(a<8){
    float tap=taps[a];p.change=ease((t-tap)/.5);p.mode=a==0?4:(a==1||a==7?0:(a==5?5:1));
    p.age=t-tap+.225;p.tapx=places[a][0];p.tapy=places[a][1];
   }
   for(int i=0;i<9;++i){if(i!=a&&i!=b){sc[i]=nil;continue;}if(!sc[i])sc[i]=i<3?shot(names[i]):prototype([names[i] intValue]);}
   auto cb=[queue commandBuffer];auto enc=[cb computeCommandEncoder];
   [enc setComputePipelineState:kernel];[enc setTexture:out atIndex:0];[enc setTexture:sc[a] atIndex:1];[enc setTexture:sc[b] atIndex:2];[enc setTexture:plate atIndex:3];[enc setBytes:&p length:sizeof(p) atIndex:0];
   [enc dispatchThreads:MTLSizeMake(W,H,1) threadsPerThreadgroup:MTLSizeMake(16,16,1)];[enc endEncoding];[cb commit];[cb waitUntilCompleted];if(cb.error){NSLog(@"%@",cb.error);return 1;}
   [out getBytes:pix.data() bytesPerRow:W*4 fromRegion:MTLRegionMake2D(0,0,W,H) mipmapLevel:0];
   if(fwrite(pix.data(),1,pix.size(),stdout)!=pix.size())return 4;
  }
 }
}
