export function withDeadline<T>(operation:Promise<T>, ms:number):Promise<T> {
  return new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>reject(new Error("Jira did not respond in time")),ms);
    operation.then(value=>{
      clearTimeout(timer);
      resolve(value);
    },error=>{
      clearTimeout(timer);
      reject(error);
    });
  });
}
