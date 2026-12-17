// Observe the actual player, never a second native audio-focus owner.
export class PlaybackRecovery {
  constructor({player,context,allowed,onChange,delay=150}) {
    Object.assign(this,{player,context,allowed,onChange,delay});
    this.active=false;this.waiting=false;this.timer=null;this.generation=0;
    player.addEventListener('playing',()=>{this.active=true;this.watchContext();this.clear();});
    player.addEventListener('pause',()=>{
      clearTimeout(this.timer);
      this.timer=setTimeout(()=>{
        if(this.active&&this.allowed()&&player.paused&&!player.ended)this.show();
      },delay);
    });
    for(const name of ['ended','error','emptied'])player.addEventListener(name,()=>this.reset());
  }
  clear(){clearTimeout(this.timer);this.waiting=false;this.onChange(false);}
  show(error=false){this.waiting=true;this.onChange(true,error);}
  watchContext(){
    const context=this.context();if(!context||context===this.observedContext)return;
    this.observedContext?.removeEventListener?.('statechange',this.contextChanged);
    this.observedContext=context;
    this.contextChanged=()=>{
      if(!this.active||!this.allowed())return;
      if(['suspended','interrupted'].includes(context.state))this.show();
      else if(context.state==='running'&&!this.player.paused)this.clear();
    };
    context.addEventListener?.('statechange',this.contextChanged);
  }
  reset(){this.generation++;this.active=false;this.clear();}
  async resume(){
    if(!this.allowed()||!this.player.getAttribute('src')||this.player.ended)return;
    const generation=this.generation;
    try{
      await this.context()?.resume();
      if(!this.allowed()||generation!==this.generation)return;
      await this.player.play();if(generation===this.generation)this.clear();
    }
    catch{if(this.allowed()&&generation===this.generation)this.show(true);}
  }
}
