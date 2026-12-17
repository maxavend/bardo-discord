#include <cmath>
#include <cstdio>
#include <algorithm>
#include <vector>
using namespace std;
const int sr=48000;
const double pi=3.141592653589793, tau=2*pi,dur=26.;
const int n=sr*dur;
vector<double> L(n),R(n);
double hz(double k){return 440*exp2((k-69)/12);}
double ramp(double x){return max(0.,min(1.,x));}
double rnd(){static unsigned int i=272637;i^=i<<13;i^=i>>17;i^=i<<5;return (i/2147483648.-1.);}
void note(double s,double len,int midi,double vol,double pan,int voice){
 int f0=s*sr;
 double fr=hz(midi);
 double prev=0;
 for(int i=0;i<len*sr&&i+f0<n;++i){
  double t=i/(double)sr,a=t*tau*fr,h=t/len,b=0.;
  double noise=rnd(),hi=noise-prev;prev=noise;
  if(voice==0)b=(sin(a+.7*sin(2*a)*exp(-12*t))+.33*sin(2.001*a)*exp(-5*t)+.1*sin(3.01*a))*exp(-4*h)*ramp(t*275);
  if(voice==1)b=(sin(a)+.5*sin(a*1.003)+.3*sin(2.007*a))*sin(pi*h)*.8;
  if(voice==2)b=sin(a+13*(1.-exp(-36*t)))*exp(-10*t)*ramp(650*t);
  if(voice==3)b=hi*exp(-10*h)*.6;
  if(voice==4)b=(sin(a+4*(1.-exp(-60*t)))+.3*sin(2.07*a)+.22*noise*exp(-300*t))*exp(-9*h)*ramp(t*800);
  if(voice==5)b=(sin(a)+.2*sin(2*a))*exp(-2.8*h)*ramp(t*45);
  b*=vol*ramp((len-t)*20);
  L[i+f0]+=b*sqrt(1.-pan);R[i+f0]+=b*sqrt(pan);
 }
}
int main(){
 int chords[][5]={{38,57,61,64,66},{42,57,61,64,68},{45,56,59,61,64},{40,56,59,62,66},{38,57,61,64,69},{42,56,57,61,64},{45,56,59,61,64}};
 int seq[]={1,3,4,2,3,1,2,4};
 for(int k=0;k<7;++k){
  int *c=chords[k];double t=4*k;
  for(int j=1;j<=4;++j){
   note(t+.023*j,k==6?2:4.5,c[j],.043,(j%2?.54:-.54),1);
   note(t+.028*j,2.45,c[j],.057,(j-2.)*.23,0);
  }
  if(k==6){note(t+.22,1.9,81,.096,0,0);break;}
  for(int j=0;j<8;++j){
   double b=t+j*.5;
   if(j==0||j==3||j==4||j==7)note(b,1.1,c[0]+(j==3?12:0),.133,0,5);
   if(k>0&&b<23.5){
    if(j%2==0||j==3)note(b,.39,31,.295,0,2);
    if(j%4==2){note(b,.13,49,.14,0,4);note(b+.012,.17,89,.084,-.1,3);}
    note(b+.25,.126,0,.056,.48,3);if(j%2)note(b+.378,.08,0,.025,-.45,3);
   }
   if(j!=2&&j!=5)note(b+(j==3?.25:0.),1.75,c[seq[(j+(k%2)*3)%8]]+12,.079,.42*sin(b*3),0);
  }
 }
 for(double t:{1.5,3.5,6.,8.,11.,14.5,17.5,20.5}){note(t,.15,84,.147,0,4);note(t+.063,.25,91,.07,.14,4);}
 for(int i=0;i<n;++i){
  if(!isfinite(L[i]))L[i]=0;if(!isfinite(R[i]))R[i]=0;
  double gain=ramp(i/600.)*ramp((n-i)/46000.);
  short pair[2]={short(30600*tanh(1.53*L[i])*gain),short(30600*tanh(1.53*R[i])*gain)};
  fwrite(pair,2,2,stdout);
 }
}
